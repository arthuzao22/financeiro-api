// S7.4 · confirmar, descartar e desfazer pela rota (RN-07c, RN-17, RN-18, D48 c, D97, D98), com o arquivo A
// das regras: três novas, uma possível duplicada (posição 4) e uma de antes do corte. Dinheiro em centavos.
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  extratoDe,
  JUSTIFICATIVA,
  mudarConta,
  statusDe,
} from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo, erroDe } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { alterar, contaDe, obter } from '../../contas-financeiras/__tests__/cenario-de-contas.js';
import {
  aceitarTudo,
  agir,
  auditoriasDe,
  type Bancada,
  type Cena,
  confirmarOk,
  criarOk,
  descartarOk,
  desfazerOk,
  encerrarBancadas,
  enviar,
  importar,
  linhasGravadas,
  novaBancada,
  novaCena,
  ofx,
  previa,
  processar,
  sessaoCom,
  type Transacao,
} from './apoio-das-importacoes.js';

let bancada: Bancada;
beforeAll(() => {
  bancada = novaBancada();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const TARIFA = { valor: -990n, memo: 'TARIFA' };
const A2 = { valor: 50_000n, fitid: 'A2', memo: 'PIX' };
const L3 = { ...TARIFA, fitid: 'A3' };
const L4 = { ...TARIFA, fitid: 'A4' };
const ARQUIVO_A: readonly Transacao[] = [
  { valor: -15_000n, fitid: 'A1', data: '20261205', memo: 'BOLETO' },
  A2,
  L3,
  L4,
  { valor: -2_000n, fitid: 'A5', data: '20261130', memo: 'ANTIGA' },
];
const ARQUIVO_B: readonly Transacao[] = [
  A2,
  L3,
  L4,
  { valor: -7_000n, fitid: 'B1', data: '20261212', memo: 'LUZ' },
];
const COM_L4 = { versao: 2, duplicadasAceitas: [4], justificativa: JUSTIFICATIVA };
const SEM_L4 = { versao: 2, duplicadasAceitas: [] };

/** Conta com corte em 01/12/2026 e saldo de R$ 1.000,00. */
async function cenaA(): Promise<Cena> {
  const cena = await novaCena(bancada);
  await mudarConta(cena.contaId, { data_saldo_inicial: '2026-12-01' }, dono);
  return cena;
}

async function comPrevia(): Promise<{ readonly cena: Cena; readonly id: string }> {
  const cena = await cenaA();
  return { cena, id: await importar(cena, ofx(ARQUIVO_A)) };
}

const confirmar = async (cena: Cena, id: string, corpo: object): Promise<Response> =>
  agir(cena, { acao: 'confirmar', id, corpo });

const recusaDe = (resposta: Response): unknown[] => {
  const { codigo, detalhes } = erroDe(resposta);
  return [resposta.status, codigo, detalhes];
};

/** Linhas ativas da conta, em centavos, e o saldo, que nenhuma ação daqui muda. */
async function somaDa(cena: Cena): Promise<unknown> {
  const { rows } = await dono.query(
    `select coalesce(sum(e.valor) * 100, 0)::int as soma, count(e.id)::int as linhas,
            (c.saldo_atual * 100)::int as saldo
       from contas_financeiras c
       left join extrato_linhas e on e.conta_id = c.id and e.anulada_em is null
      where c.id = $1 group by c.saldo_atual`,
    [cena.contaId],
  );
  return rows[0];
}

/** Recusada: nada entrou e a importação segue como estava. */
async function nadaMudou(cena: Cena, id: string): Promise<void> {
  expect(await somaDa(cena)).toEqual({ soma: 0, linhas: 0, saldo: 100_000 });
  expect((await previa(cena, id)).dados).toMatchObject({ status: 'pronta', versao: 2 });
  expect(await auditoriasDe(id)).toHaveLength(1);
}

async function vencer(id: string): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `update importacoes_extrato set created_at = now() - interval '8 days', expira_em = now()
        where id = $1`,
      [id],
    );
  });
}

describe('confirmar', () => {
  it('1: com a duplicada aceita, entram 4; justificativa e quem confirmou são auditados', async () => {
    const { cena, id } = await comPrevia();
    const resposta = await confirmar(cena, id, COM_L4);
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    expect(resposta.body).toMatchObject({
      dados: {
        id,
        status: 'confirmada',
        versao: 3,
        acoesPermitidas: ['desfazer'],
        resultado: { novas: 3, duplicadasAceitas: 1, duplicadasRecusadas: 0 },
      },
    });
    expect(await somaDa(cena)).toEqual({ soma: 33_020, linhas: 4, saldo: 100_000 });
    expect((await auditoriasDe(id)).at(-1)).toEqual({
      acao: 'importacao.confirmar',
      usuario: cena.usuarioId,
      antes: { status: 'pronta', versao: 2 },
      depois: {
        status: 'confirmada',
        versao: 3,
        origem: 'painel',
        confirmada_por: cena.usuarioId,
        conta_divergente_aceita: false,
        justificativa_duplicadas: JUSTIFICATIVA,
      },
    });
  });

  it('2 e 8: recusada, a duplicada fica de fora; reimportada e aceita, entra', async () => {
    const { cena, id } = await comPrevia();
    const { resultado } = await confirmarOk(cena, id, { justificativa: 'curta' });
    expect(resultado).toEqual({ novas: 3, duplicadasAceitas: 0, duplicadasRecusadas: 1 });
    expect(await somaDa(cena)).toMatchObject({ soma: 34_010, linhas: 3 });
    const outra = await importar(cena, ofx(ARQUIVO_A));
    expect((await aceitarTudo(cena, outra)).contadores).toMatchObject({ novas: 0, jaImportadas: 3 });
    expect(await somaDa(cena)).toMatchObject({ soma: 33_020, linhas: 4 });
  });

  it('7: nada a levar também se confirma, com 0 linhas', async () => {
    const { cena, id } = await comPrevia();
    await aceitarTudo(cena, id);
    const { resultado } = await confirmarOk(cena, await importar(cena, ofx(ARQUIVO_A)));
    expect(resultado).toEqual({ novas: 0, duplicadasAceitas: 0, duplicadasRecusadas: 0 });
    expect(await somaDa(cena)).toMatchObject({ soma: 33_020, linhas: 4 });
  });

  it('3 a 5: sem decisão, sem justificativa ou com posição errada, nada é gravado', async () => {
    const { cena, id } = await comPrevia();
    const recusas = [
      await confirmar(cena, id, { versao: 2 }),
      await confirmar(cena, id, { versao: 2, duplicadasAceitas: [4] }),
      await confirmar(cena, id, { ...COM_L4, duplicadasAceitas: [99, 5, 4, 1] }),
      await confirmar(cena, id, { ...COM_L4, duplicadasAceitas: [4, 4] }),
      await confirmar(cena, id, { ...COM_L4, linhas: [] }),
    ].map(recusaDe);
    expect(recusas).toEqual([
      [422, 'duplicadas_sem_decisao', { quantidade: 1 }],
      [422, 'justificativa_obrigatoria', { minimo: 10 }],
      [422, 'linha_nao_e_possivel_duplicada', { posicoes: [1, 5, 99] }],
      [400, 'validacao', expect.anything()],
      [400, 'validacao', expect.anything()],
    ]);
    await nadaMudou(cena, id);
  });

  it('6: D98: conta divergente só com o aceite, que fica gravado', async () => {
    const cena = await cenaA();
    const id = await importar(cena, ofx([A2], { conta: '99999-9' }));
    expect(recusaDe(await confirmar(cena, id, { versao: 2 }))).toEqual([
      422,
      'conta_divergente_nao_confirmada',
      {},
    ]);
    await confirmarOk(cena, id, { aceitarContaDivergente: true });
    expect((await auditoriasDe(id)).at(-1)).toMatchObject({ depois: { conta_divergente_aceita: true } });
  });

  it('com a conta conferindo, o aceite é ignorado', async () => {
    const { cena, id } = await comPrevia();
    await confirmarOk(cena, id, { aceitarContaDivergente: true });
    expect((await auditoriasDe(id)).at(-1)).toMatchObject({ depois: { conta_divergente_aceita: false } });
  });

  it.each([
    ['15: corte adiado para depois de uma nova', { data_saldo_inicial: '2026-12-06' }],
    ['16: corte recuado até a ignorada por ele', { data_saldo_inicial: '2026-11-25' }],
    ['número da conta trocado', { conta: '8888-1' }],
  ])('%s: 409 previa_desatualizada', async (_nome, mudanca) => {
    const { cena, id } = await comPrevia();
    await mudarConta(cena.contaId, mudanca, dono);
    expect(recusaDe(await confirmar(cena, id, { versao: 2 }))).toEqual([409, 'previa_desatualizada', {}]);
    await nadaMudou(cena, id);
  });

  it('17: corte que não muda nenhuma linha não atrapalha', async () => {
    const { cena, id } = await comPrevia();
    await mudarConta(cena.contaId, { data_saldo_inicial: '2026-12-03' }, dono);
    await aceitarTudo(cena, id);
    expect(await somaDa(cena)).toMatchObject({ soma: 33_020, linhas: 4 });
  });

  it('corte adiado que só alcança a duplicada recusada: confirma', async () => {
    const cena = await cenaA();
    const repetida = { ...TARIFA, data: '20261205' };
    const linhas = [repetida, repetida, A2];
    await confirmarOk(cena, await importar(cena, ofx([repetida])));
    const id = await importar(cena, ofx(linhas));
    await comoDonoEmTransacao(async (x) => {
      await x.query(`set local session_replication_role = 'replica'`);
      await mudarConta(cena.contaId, { data_saldo_inicial: '2026-12-08' }, x);
    });
    expect(recusaDe(await confirmar(cena, id, { ...COM_L4, duplicadasAceitas: [2] }))).toEqual([
      409,
      'previa_desatualizada',
      {},
    ]);
    expect((await confirmarOk(cena, id)).resultado).toMatchObject({ novas: 1, duplicadasRecusadas: 1 });
  });

  it('18: vencida: 422 importacao_expirada; descartar segue possível', async () => {
    const { cena, id } = await comPrevia();
    await vencer(id);
    expect(recusaDe(await confirmar(cena, id, SEM_L4))).toEqual([422, 'importacao_expirada', {}]);
    await nadaMudou(cena, id);
    expect((await descartarOk(cena, id)).status).toBe('descartada');
  });

  it.each([
    ['conta_inativa', { ativo: false }],
    ['conta_nao_aceita_extrato', { tipo: 'caixa', banco_codigo: null, agencia: null, conta: null }],
  ])('19: %s: o confirmar some e é recusado; descartar segue', async (codigo, mudanca) => {
    const { cena, id } = await comPrevia();
    await mudarConta(cena.contaId, mudanca, dono);
    expect((await previa(cena, id)).dados.acoesPermitidas).toEqual(['descartar']);
    expect(recusaDe(await confirmar(cena, id, SEM_L4))).toEqual([422, codigo, {}]);
    await descartarOk(cena, id);
  });

  it('20: duas ao mesmo tempo: uma entra, a outra recebe 409 com a versão', async () => {
    const { cena, id } = await comPrevia();
    const respostas = await Promise.all([confirmar(cena, id, COM_L4), confirmar(cena, id, COM_L4)]);
    expect(respostas.map(({ status }) => status).sort()).toEqual([200, 409]);
    const recusada = respostas.find(({ status }) => status === 409);
    expect(recusada && recusaDe(recusada)).toEqual([409, 'estado_alterado', { versao: 3 }]);
    expect(await somaDa(cena)).toMatchObject({ linhas: 4 });
    expect(await auditoriasDe(id)).toHaveLength(2);
  });

  it('21: a mesma chave devolve a mesma resposta', async () => {
    const { cena, id } = await comPrevia();
    const pedido = { acao: 'confirmar', id, corpo: COM_L4 } as const;
    const chave = novaChave('importacao');
    const primeira = await agir(cena, pedido, { chave });
    const repetida = await agir(cena, pedido, { chave });
    expect([repetida.status, repetida.body]).toEqual([200, primeira.body]);
    expect(await somaDa(cena)).toMatchObject({ linhas: 4 });
  });
});

describe('descartar', () => {
  it('de processando: libera a conta, e o job que chega depois não grava nada', async () => {
    const cena = await cenaA();
    const arquivoId = await enviar(cena, ofx(ARQUIVO_A));
    const { id } = await criarOk(cena, { arquivoId });
    expect(await descartarOk(cena, id)).toMatchObject({ status: 'descartada', acoesPermitidas: [] });
    await processar(cena, id);
    expect([await statusDe(id), await linhasGravadas(id)]).toEqual(['descartada', 0]);
    expect((await auditoriasDe(id)).at(-1)).toMatchObject({
      acao: 'importacao.descartar',
      usuario: cena.usuarioId,
    });
    await criarOk(cena, { arquivoId });
  });
});

describe('desfazer', () => {
  const desfazer = async (cena: Cena, id: string, corpo: object): Promise<Response> =>
    agir(cena, { acao: 'desfazer', id, corpo });

  it('9 e 10: anula todas, também com a conta inativa, e o arquivo entra de novo', async () => {
    const { cena, id } = await comPrevia();
    await aceitarTudo(cena, id);
    await mudarConta(cena.contaId, { ativo: false }, dono);
    expect(await desfazerOk(cena, id)).toMatchObject({
      status: 'desfeita',
      linhasAnuladas: 4,
      reimportar: [],
    });
    expect(await somaDa(cena)).toEqual({ soma: 0, linhas: 0, saldo: 100_000 });
    expect((await auditoriasDe(id)).at(-1)).toMatchObject({
      acao: 'importacao.desfazer',
      depois: { justificativa: 'Importada na conta errada', desfeita_por: cena.usuarioId },
    });
    await mudarConta(cena.contaId, { ativo: true }, dono);
    await aceitarTudo(cena, await importar(cena, ofx(ARQUIVO_A)));
    expect(await somaDa(cena)).toMatchObject({ soma: 33_020, linhas: 4 });
    expect((await extratoDe(id)).every(({ anulada }) => anulada)).toBe(true);
  });

  it('11: sem justificativa, 422 e nada muda', async () => {
    const { cena, id } = await comPrevia();
    await aceitarTudo(cena, id);
    const resposta = await desfazer(cena, id, { versao: 3 });
    expect(recusaDe(resposta)).toEqual([422, 'justificativa_obrigatoria', { minimo: 10 }]);
    expect(await somaDa(cena)).toMatchObject({ soma: 33_020 });
  });

  it('12: com outra aberta, mesmo vencida, 409 com o id; descartada, desfaz', async () => {
    const { cena, id } = await comPrevia();
    await aceitarTudo(cena, id);
    const outra = await importar(cena, ofx(ARQUIVO_B));
    await vencer(outra);
    expect((await previa(cena, id)).dados.acoesPermitidas).toEqual([]);
    const recusada = await desfazer(cena, id, { versao: 3 });
    expect(recusaDe(recusada)).toEqual([409, 'importacao_em_andamento', { importacaoId: outra }]);
    await descartarOk(cena, outra);
    expect((await desfazerOk(cena, id)).linhasAnuladas).toBe(4);
  });

  it('13: avisa a outra importação que contava com estas linhas', async () => {
    const { cena, id } = await comPrevia();
    await aceitarTudo(cena, id);
    const b = await importar(cena, ofx(ARQUIVO_B));
    const { arquivoId } = await confirmarOk(cena, b);
    expect(await somaDa(cena)).toMatchObject({ soma: 26_020 });
    const { reimportar } = await desfazerOk(cena, id);
    expect(reimportar).toEqual([{ importacaoId: b, arquivoId, linhas: 3 }]);
    expect(await somaDa(cena)).toMatchObject({ soma: -7_000, linhas: 1 });
  });

  it('avisa também a duplicada recusada na de depois; a aceita e a recusada na de antes, não', async () => {
    const cena = await cenaA();
    const sem = (fitid: string): Transacao => ({ ...TARIFA, fitid });
    const antes = await importar(cena, ofx([L3, L4]));
    await confirmarOk(cena, antes);
    const desfeita = await importar(cena, ofx([sem('C1')]));
    await aceitarTudo(cena, desfeita);
    const aceita = await importar(cena, ofx([sem('C2')]));
    await aceitarTudo(cena, aceita);
    const recusada = await importar(cena, ofx([sem('C3')]));
    const { arquivoId, resultado } = await confirmarOk(cena, recusada);
    expect(resultado).toMatchObject({ duplicadasRecusadas: 1 });
    const { reimportar } = await desfazerOk(cena, desfeita);
    expect(reimportar).toEqual([{ importacaoId: recusada, arquivoId, linhas: 1 }]);
  });
});

describe('estado e acesso', () => {
  it('24: ação que o estado não aceita: 409 transicao_invalida; versão velha vem antes', async () => {
    const { cena, id } = await comPrevia();
    const justificativa = JUSTIFICATIVA;
    const desfazer = await agir(cena, { acao: 'desfazer', id, corpo: { versao: 2, justificativa } });
    const velha = await agir(cena, { acao: 'desfazer', id, corpo: { versao: 1, justificativa } });
    await descartarOk(cena, id);
    const confirmada = await confirmar(cena, id, { versao: 3 });
    expect([desfazer, velha, confirmada].map((r) => recusaDe(r).slice(0, 2))).toEqual([
      [409, 'transicao_invalida'],
      [409, 'estado_alterado'],
      [409, 'transicao_invalida'],
    ]);
  });

  it('25: 403 sem extratos.importar; 404 de outra empresa', async () => {
    const [{ cena, id }, outra] = [await comPrevia(), await cenaA()];
    const sessao = await sessaoCom(cena, { papel: 'operador' });
    for (const acao of ['confirmar', 'descartar', 'desfazer'] as const) {
      const pedido = { acao, id, corpo: { versao: 2 } };
      expect(recusaDe(await agir(cena, pedido, { sessao })).slice(0, 2)).toEqual([403, 'sem_permissao']);
      expect(recusaDe(await agir(outra, pedido)).slice(0, 2)).toEqual([404, 'nao_encontrado']);
    }
    await nadaMudou(cena, id);
  });
});

describe('27: D48 (c): conta com extrato', () => {
  it('corte, tipo e saldo inicial não mudam até a importação ser desfeita', async () => {
    const { cena, id } = await comPrevia();
    const { app, sessao, contaId } = cena;
    const { versao } = contaDe(await obter(app, sessao, contaId));
    await aceitarTudo(cena, id);
    expect(contaDe(await obter(app, sessao, contaId)).emUso).toBe(true);
    const mudancas = [
      { saldoInicial: '50.00' },
      { dataSaldoInicial: '2026-12-02' },
      { tipo: 'aplicacao', bancoCodigo: '999', agencia: '0001', conta: '12345-6' },
    ];
    for (const mudanca of mudancas) {
      const resposta = await alterar(app, sessao, contaId).send({ versao, ...mudanca });
      expect([resposta.status, erroDe(resposta).codigo]).toEqual([422, 'conta_em_uso']);
    }
    await desfazerOk(cena, id);
    const livre = await alterar(app, sessao, contaId).send({ versao, saldoInicial: '50.00' });
    expect(contaDe(livre)).toMatchObject({ saldoInicial: '50.00', saldoAtual: '50.00', emUso: false });
  });
});
