// S5.3 · PATCH /aprovacoes/regras/:id (D60 f, D61, D62 c; RN-18): troca de níveis, PATCH que não muda
// nada, auditoria só do que mudou (sempre com o nome), ativar e desativar; solicitação em curso e título
// aberto intactos.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { RECUSA } from '../../../infra/db/__tests__/cena-de-aprovacao.js';
import {
  decidir,
  inserirSolicitacao,
  mudarSolicitacao,
  porPessoas,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  comoApp,
  comoDonoEmTransacao,
  dono,
  encerrarPools,
  inserirAnalitica,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { gravadoDo } from '../../titulos/__tests__/apoio-de-edicao.js';
import {
  alterar,
  alterarOk,
  auditoriasDa,
  type Cena,
  cenaDeRegras,
  cenaDeRegrasComTitulo,
  criarOk,
  dePapel,
  dePessoas,
  gravadoNa,
  nivelGravado,
  pessoa,
  recusada,
  type Regra,
  regraDe,
} from './apoio-de-regras.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const ADMIN = dePapel('admin_empresa');

/** As linhas dos níveis, com os ids: regravar os mesmos níveis também aparece. */
async function linhasDosNiveis(regraId: string): Promise<unknown[]> {
  const { rows } = await dono.query<object>('select * from regra_niveis where regra_id = $1 order by ordem', [
    regraId,
  ]);
  return rows;
}

describe('Trocar os níveis (D61 c)', () => {
  it('3 → 1 → 3: ficam só os níveis novos, renumerados; auditoria com antes e depois', async () => {
    const cena = await cenaDeRegras();
    const [a, b] = [await pessoa(cena), await pessoa(cena)];
    const tres = [dePessoas([a]), dePessoas([b]), ADMIN];
    const um = [dePessoas([b])];
    const outros = [ADMIN, dePapel('aprovador', 2), dePessoas([a])];
    const regra = await criarOk(cena, { niveis: tres });

    const comUm = await alterarOk(cena, regra, { niveis: um });
    expect(await linhasDosNiveis(regra.id)).toHaveLength(1);
    const comTres = await alterarOk(cena, comUm, { niveis: outros });

    expect(comUm.niveis).toMatchObject([{ ordem: 1, papel: null, usuarios: [{ id: b }] }]);
    expect(comTres.niveis).toMatchObject([
      { ordem: 1, aprovacoesMinimas: 1, papel: 'admin_empresa', usuarios: [] },
      { ordem: 2, aprovacoesMinimas: 2, papel: 'aprovador', usuarios: [] },
      { ordem: 3, aprovacoesMinimas: 1, papel: null, usuarios: [{ id: a }] },
    ]);
    expect(await linhasDosNiveis(regra.id)).toHaveLength(3);
    const numerar = (niveis: readonly object[]): object[] => niveis.map((n, i) => nivelGravado(i + 1, n));
    expect((await auditoriasDa(regra.id)).slice(1)).toMatchObject([
      { antes: { niveis: numerar(tres) }, depois: { niveis: numerar(um) } },
      { antes: { niveis: numerar(um) }, depois: { niveis: numerar(outros) } },
    ]);
  });

  it('os mesmos níveis em outra ordem são outra regra', async () => {
    const cena = await cenaDeRegras();
    const a = await pessoa(cena);
    const regra = await criarOk(cena, { niveis: [dePessoas([a]), ADMIN] });

    const depois = await alterarOk(cena, regra, { niveis: [ADMIN, dePessoas([a])] });

    expect(depois.niveis.map((n) => n.papel)).toEqual(['admin_empresa', null]);
  });
});

describe('Auditoria (RN-18)', () => {
  it('renomear audita nome e versao, antes e depois, e nada mais; os níveis não são regravados', async () => {
    const cena = await cenaDeRegras();
    const regra = await criarOk(cena, { nome: 'Velho' });
    const antes = await linhasDosNiveis(regra.id);

    await alterarOk(cena, regra, { nome: 'Novo', prioridade: regra.prioridade });

    expect((await auditoriasDa(regra.id)).slice(1)).toEqual([
      {
        acao: 'regra_aprovacao.alterar',
        organizacao_id: cena.empresa,
        usuario_id: cena.usuarioId,
        antes: { nome: 'Velho', versao: 1 },
        depois: { nome: 'Novo', versao: 2 },
      },
    ]);
    expect(await linhasDosNiveis(regra.id)).toEqual(antes);
  });

  it('desativar e reativar: o nome vai no antes e no depois mesmo sem mudar; ação contrária no DTO', async () => {
    const cena = await cenaDeRegras();
    const nome = 'Diretoria';
    const regra = await criarOk(cena, { nome });

    const inativa = await alterarOk(cena, regra, { ativo: false });
    const ativa = await alterarOk(cena, inativa, { ativo: true });

    expect(inativa).toMatchObject({ ativo: false, versao: 2, acoesPermitidas: ['alterar', 'ativar'] });
    expect(ativa).toEqual({ ...regra, versao: 3 });
    const alteracoes = (await auditoriasDa(regra.id)).slice(1);
    expect(alteracoes.map(({ antes, depois }) => ({ antes, depois }))).toEqual([
      { antes: { nome, ativo: true, versao: 1 }, depois: { nome, ativo: false, versao: 2 } },
      { antes: { nome, ativo: false, versao: 2 }, depois: { nome, ativo: true, versao: 3 } },
    ]);
  });

  it('PATCH sem mudança real (valores iguais, listas em outra ordem e caixa) → 200 e nada gravado', async () => {
    const cena = await cenaDeRegras();
    const organizacaoId = cena.empresa;
    const pessoas = [await pessoa(cena), await pessoa(cena)];
    const categorias = [await inserirAnalitica({ organizacaoId }), await inserirAnalitica({ organizacaoId })];
    const campos = { nome: 'Igual', valorMinimo: '10.50', categoriaIds: categorias };
    const regra = await criarOk(cena, { ...campos, niveis: [dePessoas(pessoas)] });
    const antes = await gravadoNa(cena.empresa);

    const corpo = {
      versao: 1,
      nome: ' Igual ',
      ativo: true,
      valorMinimo: '10.5',
      valorMaximo: null,
      categoriaIds: categorias.toReversed().map((id) => id.toUpperCase()),
      niveis: [{ ...dePessoas(pessoas.toReversed()), papel: null }],
    };
    const resposta = await alterar(cena, { id: regra.id, corpo });

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    expect(regraDe(resposta)).toEqual(regra);
    expect(await gravadoNa(cena.empresa)).toEqual(antes);
  });

  it('sem mudança real, mas com a versão velha → 409 com a versão atual', async () => {
    const cena = await cenaDeRegras();
    const regra = await criarOk(cena);
    await alterarOk(cena, regra, { nome: 'Dois' });

    const pedir = async (): Promise<Response> =>
      alterar(cena, { id: regra.id, corpo: { versao: 1, nome: 'Dois' } });

    expect(await recusada(cena, pedir)).toEqual({
      status: 409,
      codigo: 'estado_alterado',
      detalhes: { versao: 2 },
    });
  });
});

interface CenaPendente {
  readonly cena: Cena;
  readonly tituloId: string;
  readonly solicitacaoId: string;
  readonly aprovador: string;
  readonly regra: Regra;
}

/** O título de R$ 1.000,00 em aprovação por uma regra criada pela rota, com um aprovador nomeado. */
async function cenaPendente(): Promise<CenaPendente> {
  const { cena, tituloId } = await cenaDeRegrasComTitulo();
  const organizacaoId = cena.empresa;
  const aprovador = await pessoa(cena);
  const regra = await criarOk(cena, { valorMinimo: '1000.00', niveis: [dePessoas([aprovador])] });
  const retratada = { id: regra.id, niveis: [porPessoas(1, 1, [aprovador])] };
  let solicitacaoId = '';
  await comoDonoEmTransacao(async (c) => {
    const nova = { organizacaoId, tituloId, regra: retratada, motivo: 'alteracao' };
    solicitacaoId = await inserirSolicitacao(nova, c);
    await c.query(`update titulos set status = 'aguardando_aprovacao' where id = $1`, [tituloId]);
  });
  return { cena, tituloId, solicitacaoId, aprovador, regra };
}

async function solicitacoesDo(tituloId: string): Promise<unknown[]> {
  return (await dono.query<object>('select * from solicitacoes_aprovacao where titulo_id = $1', [tituloId]))
    .rows;
}

/** A pessoa aprova o nível único e o título abre, no mesmo COMMIT, como a aplicação fará. */
async function aprovarComo(p: CenaPendente, usuarioId: string): Promise<void> {
  const quem = { organizacaoId: p.cena.empresa, usuarioId };
  await comoApp(quem, async (c) => {
    await decidir({ ...quem, solicitacaoId: p.solicitacaoId }, c);
    await mudarSolicitacao(p.solicitacaoId, `status = 'aprovada'`, c);
    await c.query(`update titulos set status = 'aberto', aprovado_em = now() where id = $1`, [p.tituloId]);
  });
}

describe('A regra muda; o que já está em curso não (D60 f, D62 c)', () => {
  it.each<[string, (novo: string) => object]>([
    ['troca de aprovador', (novo) => ({ niveis: [dePessoas([novo])] })],
    ['de um nível para três', (novo) => ({ niveis: [ADMIN, dePapel('aprovador'), dePessoas([novo])] })],
    ['desativada', () => ({ ativo: false })],
    ['faixa que não pega mais o título', () => ({ valorMinimo: '1000.01' })],
  ])('%s com solicitação pendente → título, solicitação e retrato iguais', async (_caso, mudancas) => {
    const p = await cenaPendente();
    const antes = [await gravadoDo(p.tituloId), await solicitacoesDo(p.tituloId)];
    expect(antes[1]).toMatchObject([{ status: 'pendente', regra_snapshot: { id: p.regra.id } }]);

    await alterarOk(p.cena, p.regra, mudancas(await pessoa(p.cena)));

    expect([await gravadoDo(p.tituloId), await solicitacoesDo(p.tituloId)]).toEqual(antes);
  });

  it('RN-08: trocado o aprovador e desativada a regra, decide quem está no retrato, não o novo', async () => {
    const p = await cenaPendente();
    const novo = await pessoa(p.cena);
    await alterarOk(p.cena, p.regra, { niveis: [dePessoas([novo])], ativo: false });

    await expect(aprovarComo(p, novo)).rejects.toMatchObject(RECUSA.foraDoNivel);
    await aprovarComo(p, p.aprovador);

    expect(await solicitacoesDo(p.tituloId)).toMatchObject([{ status: 'aprovada' }]);
  });

  it('criar, ativar e alterar regra que pega um título já aberto → o título não muda', async () => {
    const { cena, tituloId } = await cenaDeRegrasComTitulo();
    const antes = await gravadoDo(tituloId);

    const regra = await criarOk(cena, { valorMinimo: '1000.00', ativo: false });
    const ativa = await alterarOk(cena, regra, { ativo: true });
    await alterarOk(cena, ativa, { valorMinimo: '0.01' });

    expect(await gravadoDo(tituloId)).toEqual(antes);
    expect(await solicitacoesDo(tituloId)).toEqual([]);
  });
});
