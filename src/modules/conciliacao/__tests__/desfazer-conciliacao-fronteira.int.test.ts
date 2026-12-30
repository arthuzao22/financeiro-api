// S7.8b (QA) · o que a rota recusa antes de tocar no banco, com a prova de que nada foi gravado (nem auditoria nem
// evento), e quem entra: papéis, permissão avulsa, plano e empresa.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  assinar,
  criarUsuario,
  encerrarTudo,
  entrar,
  novaApp,
  type OpcoesVinculo,
  type SessaoWeb,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  JUSTIFICATIVA_DE_DESFAZER,
  pedirDesfazer,
  recusadoSemGravar,
  resumo,
} from './apoio-da-conciliacao.js';
import { type Cena, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { eventosNa, fecha, parConciliado, SALDO } from './apoio-do-desfazer.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const sessaoDe = async (cena: Cena, opcoes: OpcoesVinculo): Promise<SessaoWeb> => {
  const usuario = await criarUsuario();
  await vincular(cena.empresa, usuario.id, opcoes);
  return entrar(app, usuario.email);
};

describe('RN-17: o pedido', () => {
  let cena: Cena;
  let id: string;

  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
    ({ id } = await parConciliado(cena, -1_290n));
  });

  const justificativa = JUSTIFICATIVA_DE_DESFAZER;
  it.each<[string, object, string]>([
    ['só espaços', { justificativa: ' '.repeat(40) }, '422 justificativa_obrigatoria'],
    ['só invisíveis', { justificativa: '\u200b'.repeat(40) }, '422 justificativa_obrigatoria'],
    ['nove letras entre espaços', { justificativa: '   Nove letr   ' }, '422 justificativa_obrigatoria'],
    ['501 caracteres', { justificativa: 'x'.repeat(501) }, '400 validacao'],
    ['número', { justificativa: 1_234_567_890 }, '400 validacao'],
    ['nula', { justificativa: null }, '400 validacao'],
    ['itens a soltar', { justificativa, linhaIds: [] }, '400 validacao'],
    ['a empresa', { justificativa, organizacaoId: '01890000-0000-7000-8000-000000000000' }, '400 validacao'],
    ['a versão', { justificativa, versao: 1 }, '400 validacao'],
  ])('%s: recusado, sem evento', async (_caso, corpo, esperado) => {
    const recusa = await recusadoSemGravar(cena, async () => pedirDesfazer(cena, id, { corpo }));
    expect(`${String(recusa.status)} ${recusa.codigo}`).toBe(esperado);
    expect(await eventosNa(cena.empresa)).toEqual([]);
  });

  it.each(['1', 'abc', '01890000-0000-7000-8000-00000000000', '%20'])('id %s: 400', async (malformado) => {
    const recusa = await recusadoSemGravar(cena, async () => pedirDesfazer(cena, malformado));
    expect(recusa).toMatchObject({ status: 400, codigo: 'validacao' });
  });

  it('sem sessão 401, sem CSRF 403 e sem Idempotency-Key 400', async () => {
    const { sid, csrf } = cena.sessao;
    const postar = (): request.Test =>
      request(app).post(`/api/v1/conciliacao/${id}/desfazer`).send({ justificativa });
    const semSessao = postar().set('Idempotency-Key', novaChave('desfazer'));
    const semCsrf = postar().set('Cookie', `sid=${sid}`).set('Idempotency-Key', novaChave('desfazer'));
    const semChave = postar().set('Cookie', `sid=${sid}`).set('X-CSRF-Token', csrf);
    expect([await semSessao, await semCsrf, await semChave].map(resumo)).toEqual([
      '401 nao_autenticado',
      '403 csrf_invalido',
      '400 idempotency_key_obrigatoria',
    ]);
    await fecha(cena, { saldo: SALDO - 1_290n, ativas: 1, desfeitas: [] });
  });
});

it('RN-17: com 10 e com 500 caracteres, passa, e a repetição da chave não publica outro evento', async () => {
  const cena = await novaCenaDeConciliacao(app);
  const ids: string[] = [];
  for (const tamanho of [10, 500]) {
    const { id } = await parConciliado(cena, -BigInt(tamanho));
    const pedido = { corpo: { justificativa: 'x'.repeat(tamanho) }, chave: novaChave('desfazer') };
    expect(resumo(await pedirDesfazer(cena, id, pedido))).toBe('200');
    ids.push(id);
    expect(resumo(await pedirDesfazer(cena, id, pedido))).toBe('200');
    expect(await eventosNa(cena.empresa)).toEqual([...ids].sort());
  }
  await fecha(cena, { saldo: SALDO - 510n, ativas: 0, desfeitas: ids });
});

describe('6, RN-06: quem pode', () => {
  it('admin e financeiro; os outros papéis, só com a permissão avulsa', async () => {
    const cena = await novaCenaDeConciliacao(app);
    const permissao = 'conciliacao.desfazer';
    const casos: readonly (readonly [OpcoesVinculo, string])[] = [
      [{ papel: 'admin_empresa' }, '200'],
      [{ papel: 'financeiro' }, '200'],
      [{ papel: 'operador', extras: [permissao] }, '200'],
      [{ papel: 'admin_empresa', negadas: [permissao] }, '403 sem_permissao'],
      [{ papel: 'aprovador' }, '403 sem_permissao'],
      [{ papel: 'operador' }, '403 sem_permissao'],
      [{ papel: 'leitura' }, '403 sem_permissao'],
    ];
    const desfeitas: string[] = [];
    let saldo = SALDO;
    for (const [vinculo, esperado] of casos) {
      const { id } = await parConciliado(cena, -100n);
      saldo -= 100n;
      const sessao = await sessaoDe(cena, vinculo);
      expect(resumo(await pedirDesfazer(cena, id, { sessao })), JSON.stringify(vinculo)).toBe(esperado);
      if (esperado === '200') desfeitas.push(id);
    }
    await fecha(cena, { saldo, ativas: 4, desfeitas });
  });

  it('o plano com outros módulos, sem o bancario: 403 modulo_inativo', async () => {
    const cena = await novaCenaDeConciliacao(app);
    const { id } = await parConciliado(cena, -100n);
    await dono.query('delete from assinaturas_plataforma where id = $1', [cena.assinaturaId]);
    await assinar({ organizacaoId: cena.empresa }, { modulos: ['aprovacoes'] });
    const recusa = await recusadoSemGravar(cena, async () => pedirDesfazer(cena, id));
    expect(recusa).toMatchObject({ status: 403, codigo: 'modulo_inativo' });
  });

  it('7, RN-01: quem é das duas empresas só alcança a da sessão', async () => {
    const [cena, vizinha] = [await novaCenaDeConciliacao(app), await novaCenaDeConciliacao(app)];
    const { id } = await parConciliado(vizinha, -100n);
    await vincular(vizinha.empresa, cena.usuarioId, { papel: 'admin_empresa' });
    const recusa = await recusadoSemGravar(vizinha, async () => pedirDesfazer(cena, id));
    expect(recusa).toMatchObject({ status: 404, codigo: 'nao_encontrado' });
    await fecha(vizinha, { saldo: SALDO - 100n, ativas: 1, desfeitas: [] });
    expect(await eventosNa(cena.empresa)).toEqual([]);
  });
});
