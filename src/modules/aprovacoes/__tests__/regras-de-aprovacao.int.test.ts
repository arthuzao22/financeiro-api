// S5.3 · /aprovacoes/regras no Postgres real (D60, D61; RN-09, RN-18): caminho feliz das 4 rotas,
// filtro, ordem da lista e quem entra (401, CSRF, papéis, módulo, outra empresa).
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAPEIS } from '../../../domain/permissoes/catalogo.js';
import {
  encerrarPools,
  inserirAnalitica,
  inserirCentro,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  assinar,
  encerrarAssinatura,
  encerrarTudo,
  entrar,
  erroSemRequestId,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario, criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  alterar,
  alterarOk,
  auditoriasDa,
  type Cena,
  cenaDeRegras,
  corpoDaRegra,
  criarOk,
  dePapel,
  dePessoas,
  FANTASMA,
  gravadoNa,
  ler,
  listar,
  nivelGravado,
  obter,
  pessoa,
  postar,
  recusada,
  recusaDe,
  type Regra,
  ROTA,
} from './apoio-de-regras.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('Caminho feliz (D61; RN-09, RN-18)', () => {
  it('POST completo → 201 com nomes e níveis na ordem da lista; audita tudo, pessoas só por id', async () => {
    const cena = await cenaDeRegras();
    const organizacaoId = cena.empresa;
    const categoriaId = await inserirAnalitica({ organizacaoId });
    const centroId = await inserirCentro({ organizacaoId });
    const pessoas = [await pessoa(cena), await pessoa(cena)].sort();

    const regra = await criarOk(cena, {
      nome: '  Marketing acima de 5 mil ',
      prioridade: 7,
      tipoTitulo: 'pagar',
      valorMinimo: '5000',
      valorMaximo: '9000.5',
      categoriaIds: [categoriaId],
      centroDeCustoIds: [centroId],
      niveis: [dePessoas(pessoas, 2), dePapel('admin_empresa')],
    });

    expect(regra).toEqual({
      id: regra.id,
      nome: 'Marketing acima de 5 mil',
      prioridade: 7,
      ativo: true,
      tipoTitulo: 'pagar',
      valorMinimo: '5000.00',
      valorMaximo: '9000.50',
      categorias: [{ id: categoriaId, nome: 'Categoria' }],
      centrosDeCusto: [{ id: centroId, nome: 'Centro' }],
      niveis: [
        {
          ordem: 1,
          aprovacoesMinimas: 2,
          papel: null,
          usuarios: pessoas.map((id) => ({ id, nome: 'Usuário Teste' })),
        },
        { ordem: 2, aprovacoesMinimas: 1, papel: 'admin_empresa', usuarios: [] },
      ],
      avisos: [],
      versao: 1,
      acoesPermitidas: ['alterar', 'desativar'],
    });
    expect(await auditoriasDa(regra.id)).toEqual([
      {
        acao: 'regra_aprovacao.criar',
        organizacao_id: organizacaoId,
        usuario_id: cena.usuarioId,
        antes: null,
        depois: {
          nome: 'Marketing acima de 5 mil',
          prioridade: 7,
          ativo: true,
          valorMinimo: '5000.00',
          valorMaximo: '9000.50',
          categoriaIds: [categoriaId],
          centroDeCustoIds: [centroId],
          niveis: [nivelGravado(1, dePessoas(pessoas, 2)), nivelGravado(2, dePapel('admin_empresa'))],
          versao: 1,
        },
      },
    ]);
  });

  it('POST mínimo → ativa, prioridade 0, sem faixa e sem filtro', async () => {
    const cena = await cenaDeRegras();

    expect(await criarOk(cena)).toMatchObject({
      prioridade: 0,
      ativo: true,
      valorMinimo: null,
      valorMaximo: null,
      categorias: [],
      centrosDeCusto: [],
    });
  });

  it('PATCH troca todos os campos de uma vez e null tira a faixa', async () => {
    const cena = await cenaDeRegras();
    const organizacaoId = cena.empresa;
    const categoriaId = await inserirAnalitica({ organizacaoId });
    const centroId = await inserirCentro({ organizacaoId });
    const regra = await criarOk(cena, { valorMinimo: '10.00', valorMaximo: '20.00' });

    const depois = await alterarOk(cena, regra, {
      nome: 'Outra',
      prioridade: 3,
      ativo: false,
      valorMinimo: null,
      valorMaximo: null,
      categoriaIds: [categoriaId],
      centroDeCustoIds: [centroId],
      niveis: [dePapel('admin_empresa'), dePapel('aprovador')],
    });

    expect(depois).toMatchObject({
      nome: 'Outra',
      prioridade: 3,
      ativo: false,
      valorMinimo: null,
      valorMaximo: null,
      categorias: [{ id: categoriaId }],
      centrosDeCusto: [{ id: centroId }],
      niveis: [
        { ordem: 1, papel: 'admin_empresa' },
        { ordem: 2, papel: 'aprovador' },
      ],
      acoesPermitidas: ['alterar', 'ativar'],
    });
  });

  it('lista: maior prioridade primeiro e, no empate, a mais antiga; ?ativo= filtra', async () => {
    const cena = await cenaDeRegras();
    await criarOk(cena, { nome: 'baixa' });
    await criarOk(cena, { nome: 'empate velha', prioridade: 5 });
    await criarOk(cena, { nome: 'empate nova', prioridade: 5, ativo: false });
    await criarOk(cena, { nome: 'alta', prioridade: 9 });
    const nomes = async (consulta: string): Promise<string[]> =>
      (await listar(cena, consulta)).map((regra) => regra.nome);

    expect(await nomes('')).toEqual(['alta', 'empate velha', 'empate nova', 'baixa']);
    expect(await nomes('?ativo=true')).toEqual(['alta', 'empate velha', 'baixa']);
    expect(await nomes('?ativo=false')).toEqual(['empate nova']);
  });

  it('empresa sem regra → lista vazia; cada item da lista é igual ao GET por id', async () => {
    const cena = await cenaDeRegras();
    expect(await listar(cena)).toEqual([]);
    const regra = await criarOk(cena, { niveis: [dePessoas([await pessoa(cena)]), dePapel('leitura')] });

    expect(await listar(cena)).toEqual([await obter(cena, regra.id)]);
  });

  it('id em maiúsculas na URL é a mesma regra', async () => {
    const cena = await cenaDeRegras();
    const regra = await criarOk(cena);

    expect(await obter(cena, regra.id.toUpperCase())).toEqual(regra);
  });

  it.each(['/nao-e-uuid', '?ativo=1', '?ativo=true&ativo=false', '?pagina=2'])(
    'GET %s → 400 validacao',
    async (caminho) => {
      const cena = await cenaDeRegras();
      expect(recusaDe(await ler(cena, caminho))).toMatchObject({ status: 400, codigo: 'validacao' });
    },
  );
});

describe('Quem entra', () => {
  let cena: Cena;
  let regra: Regra;
  const sessoes = new Map<string, SessaoWeb>();
  const SEM_PERMISSAO = PAPEIS.filter((papel) => papel !== 'admin_empresa');

  beforeAll(async () => {
    cena = await cenaDeRegras();
    regra = await criarOk(cena);
    for (const papel of SEM_PERMISSAO) {
      sessoes.set(papel, await entrar(cena.app, (await criarMembro(cena.empresa, { papel })).email));
    }
  });

  const sessaoDo = (papel: string): SessaoWeb => {
    const sessao = sessoes.get(papel);
    if (sessao === undefined) throw new Error(`sem sessão de ${papel}`);
    return sessao;
  };

  /** As 4 rotas com a sessão dada, como `status codigo`. */
  async function respostasDe(quem: Cena, sessao: SessaoWeb): Promise<string[]> {
    const respostas = [
      await ler(quem, '', sessao),
      await ler(quem, `/${regra.id}`, sessao),
      await postar(quem, { sessao, corpo: corpoDaRegra() }),
      await alterar(quem, { sessao, id: regra.id, corpo: { versao: 1, ativo: false } }),
    ];
    return respostas.map((r) => (r.status < 400 ? 'ok' : `${String(r.status)} ${recusaDe(r).codigo}`));
  }

  const nasQuatro = (recusa: string): string[] => [recusa, recusa, recusa, recusa];

  it.each(SEM_PERMISSAO)('%s → 403 sem_permissao nas 4 rotas, sem efeito', async (papel) => {
    const antes = await gravadoNa(cena.empresa);

    expect(await respostasDe(cena, sessaoDo(papel))).toEqual(nasQuatro('403 sem_permissao'));

    expect(await gravadoNa(cena.empresa)).toEqual(antes);
  });

  it('sem o módulo aprovacoes → 403 modulo_inativo nas 4 rotas, também depois de o plano acabar', async () => {
    const app = novaApp();
    const { empresa, ator, sessao } = await cenario(app);
    const semModulo = { app, empresa, usuarioId: ator.usuarioId, sessao };
    expect(await respostasDe(semModulo, sessao)).toEqual(nasQuatro('403 modulo_inativo'));

    const assinatura = await assinar({ organizacaoId: empresa }, { modulos: ['aprovacoes'] });
    await criarOk(semModulo);
    await encerrarAssinatura(assinatura);

    expect(await respostasDe(semModulo, sessao)).toEqual(nasQuatro('403 modulo_inativo'));
  });

  it('permissão extra abre as rotas a um financeiro; a negada fecha a um administrador', async () => {
    const { empresa } = cena;
    const extra = await criarMembro(empresa, { papel: 'financeiro', extras: ['aprovacoes.configurar'] });
    const negado = await criarMembro(empresa, { papel: 'admin_empresa', negadas: ['aprovacoes.configurar'] });
    const app = novaApp();
    const outra = { ...cena, app };

    expect((await ler(outra, '', await entrar(app, extra.email))).status).toBe(200);
    expect(recusaDe(await ler(outra, '', await entrar(app, negado.email)))).toEqual({
      status: 403,
      codigo: 'sem_permissao',
      detalhes: { permissao: 'aprovacoes.configurar' },
    });
  });

  it('sem sessão → 401; escrita sem X-CSRF-Token → 403 csrf_invalido; sem chave → 400', async () => {
    const sid = `sid=${cena.sessao.sid}`;
    const chave = novaChave('regras');
    const semSessao = async (): Promise<Response> => request(cena.app).get(ROTA);
    const semCsrf = async (): Promise<Response> =>
      request(cena.app).post(ROTA).set('Cookie', sid).set('Idempotency-Key', chave).send(corpoDaRegra());
    const patchSemCsrf = async (): Promise<Response> =>
      request(cena.app)
        .patch(`${ROTA}/${regra.id}`)
        .set('Cookie', sid)
        .set('Idempotency-Key', chave)
        .send({ versao: 1, nome: 'X' });
    const semChave = async (): Promise<Response> =>
      request(cena.app)
        .post(ROTA)
        .set('Cookie', sid)
        .set('X-CSRF-Token', cena.sessao.csrf)
        .send(corpoDaRegra());

    expect(await recusada(cena, semSessao)).toMatchObject({ status: 401, codigo: 'nao_autenticado' });
    expect(await recusada(cena, semCsrf)).toMatchObject({ status: 403, codigo: 'csrf_invalido' });
    expect(await recusada(cena, patchSemCsrf)).toMatchObject({ status: 403, codigo: 'csrf_invalido' });
    expect(await recusada(cena, semChave)).toMatchObject({
      status: 400,
      codigo: 'idempotency_key_obrigatoria',
    });
  });

  it('outra empresa: 404 igual ao id inexistente no GET e no PATCH, e não aparece na lista', async () => {
    const minha = await cenaDeRegras();
    const antes = await gravadoNa(cena.empresa);
    const corpo = { versao: 1, nome: 'Invadida' };

    const respostas = [
      await ler(minha, `/${regra.id}`),
      await ler(minha, `/${FANTASMA}`),
      await alterar(minha, { id: regra.id, corpo }),
      await alterar(minha, { id: FANTASMA, corpo }),
    ];

    expect(respostas.map((resposta) => resposta.status)).toEqual([404, 404, 404, 404]);
    expect(new Set(respostas.map((resposta) => JSON.stringify(erroSemRequestId(resposta)))).size).toBe(1);
    expect(await listar(minha)).toEqual([]);
    expect(await gravadoNa(cena.empresa)).toEqual(antes);
  });
});
