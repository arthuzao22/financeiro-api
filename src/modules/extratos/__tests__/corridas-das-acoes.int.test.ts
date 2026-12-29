// S7.4 (QA) · corridas de confirmar, descartar e desfazer (cenários 20 a 23), entre si e com a conta (D48 c). A ordem
// é forçada pela trava da conta, sem espera fixa: a primeira para nela e a segunda entra na fila atrás.
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { mudarConta } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo, erroDe } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  agir as agirNaConta,
  alterar,
  contaDe,
  linhaDa,
  obter,
} from '../../contas-financeiras/__tests__/cenario-de-contas.js';
import { type Comando, comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { ARQUIVO_A, ativasDa, comPrevia, type NaCena, pedir, resumo } from './apoio-das-acoes.js';
import {
  type AcaoNaRota,
  aceitarTudo,
  agir,
  auditoriasDe,
  type Bancada,
  type Cena,
  criar,
  desfazerOk,
  encerrarBancadas,
  enviar,
  importar,
  novaBancada,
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

type Acao = () => Promise<Response>;
const VAZIA = { soma: 0, linhas: 0 };
const CHEIA = { soma: 33_020, linhas: 4 };

const naConta = ({ contaId }: Pick<Cena, 'contaId'>): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];
const na =
  (alvo: NaCena, acao: AcaoNaRota, versao: number): Acao =>
  async () =>
    pedir(alvo, { acao, versao });

async function emFila({ cena }: NaCena, primeira: Acao, segunda: Acao): Promise<string[]> {
  return (await emOrdem(naConta(cena), primeira, segunda)).map(resumo);
}

/** As ações auditadas depois da criação. */
async function auditadas(id: string): Promise<unknown[]> {
  return (await auditoriasDe(id)).slice(1);
}

async function confirmada(): Promise<NaCena> {
  const alvo = await comPrevia(bancada);
  await aceitarTudo(alvo.cena, alvo.id);
  return alvo;
}

describe('entre as ações', () => {
  it('20: a segunda confirmação espera e recebe 409 com a versão nova', async () => {
    const alvo = await comPrevia(bancada);
    const confirmar = na(alvo, 'confirmar', 2);
    const [primeira, segunda] = await emOrdem(naConta(alvo.cena), confirmar, confirmar);
    expect([resumo(primeira), resumo(segunda)]).toEqual(['200', '409 estado_alterado']);
    expect(erroDe(segunda).detalhes).toEqual({ versao: 3 });
    expect(await ativasDa(alvo.cena)).toEqual(CHEIA);
    expect(await auditadas(alvo.id)).toHaveLength(1);
  });

  it('20: seis soltas ao mesmo tempo: uma entra', async () => {
    const alvo = await comPrevia(bancada);
    const respostas = await Promise.all(Array.from({ length: 6 }, na(alvo, 'confirmar', 2)));
    const esperadas = ['200', ...Array.from({ length: 5 }, () => '409 estado_alterado')];
    expect(respostas.map(resumo).sort()).toEqual(esperadas);
    expect(await ativasDa(alvo.cena)).toEqual(CHEIA);
    expect(await auditadas(alvo.id)).toHaveLength(1);
  });

  it('21: a mesma chave com a primeira em curso: 409; depois, a mesma resposta', async () => {
    const alvo = await comPrevia(bancada);
    const pedido = { acao: 'confirmar', versao: 2, chave: novaChave('importacao') } as const;
    const primeira = await comPausa([naConta(alvo.cena)], async ({ pid, soltar }) => {
      const emCurso = pedir(alvo, pedido);
      await quemEspera(pid);
      expect(resumo(await pedir(alvo, pedido))).toBe('409 requisicao_em_andamento');
      await soltar();
      return emCurso;
    });
    const repetida = await pedir(alvo, pedido);
    expect([resumo(primeira), repetida.status, repetida.body]).toEqual(['200', 200, primeira.body]);
    expect(await ativasDa(alvo.cena)).toEqual(CHEIA);
    expect(await auditadas(alvo.id)).toHaveLength(1);
  });

  it.each([
    ['confirmar', 'descartar', CHEIA],
    ['descartar', 'confirmar', VAZIA],
  ] as const)('22: %s antes de %s: vence a primeira, inteira', async (antes, depois, linhas) => {
    const alvo = await comPrevia(bancada);
    const respostas = await emFila(alvo, na(alvo, antes, 2), na(alvo, depois, 2));
    expect(respostas).toEqual(['200', '409 estado_alterado']);
    expect(await ativasDa(alvo.cena)).toEqual(linhas);
    expect(await auditadas(alvo.id)).toMatchObject([{ acao: `importacao.${antes}` }]);
  });

  it('quem esperou relê a importação: a versão velha vem antes das outras recusas', async () => {
    const alvo = await comPrevia(bancada);
    const { cena, id } = alvo;
    const semDecisao: Acao = async () => agir(cena, { acao: 'confirmar', id, corpo: { versao: 2 } });
    const respostas = await emFila(alvo, na(alvo, 'descartar', 2), semDecisao);
    expect(respostas).toEqual(['200', '409 estado_alterado']);
  });

  it('dois desfazer: um anula, o outro recebe 409', async () => {
    const alvo = await confirmada();
    const desfazer = na(alvo, 'desfazer', 3);
    expect(await emFila(alvo, desfazer, desfazer)).toEqual(['200', '409 estado_alterado']);
    expect(await ativasDa(alvo.cena)).toEqual(VAZIA);
    expect(await auditadas(alvo.id)).toHaveLength(2);
  });
});

describe('23: desfazer e abrir outra na mesma conta', () => {
  async function disputa(): Promise<{ alvo: NaCena; desfazer: Acao; abrir: Acao }> {
    const alvo = await confirmada();
    const arquivoId = await enviar(alvo.cena, ARQUIVO_A);
    const abrir: Acao = async () => criar(alvo.cena, { arquivoId });
    return { alvo, desfazer: na(alvo, 'desfazer', 3), abrir };
  }

  it('desfazer antes: 200 e 201', async () => {
    const { alvo, desfazer, abrir } = await disputa();
    expect(await emFila(alvo, desfazer, abrir)).toEqual(['200', '201']);
    expect(await ativasDa(alvo.cena)).toEqual(VAZIA);
  });

  it('abrir antes: 201, e o desfazer recebe 409 com o id da que abriu', async () => {
    const { alvo, desfazer, abrir } = await disputa();
    const [aberta, recusada] = await emOrdem(naConta(alvo.cena), abrir, desfazer);
    expect([resumo(aberta), resumo(recusada)]).toEqual(['201', '409 importacao_em_andamento']);
    expect(aberta.body).toMatchObject({ dados: { id: erroDe(recusada).detalhes.importacaoId } });
    expect(await ativasDa(alvo.cena)).toEqual(CHEIA);
    expect(await auditadas(alvo.id)).toHaveLength(1);
  });
});

/** PATCH na versão atual da conta. */
async function patchDa({ cena }: NaCena, mudanca: object): Promise<Acao> {
  const { app, sessao, contaId } = cena;
  const { versao } = contaDe(await obter(app, sessao, contaId));
  return async () => alterar(app, sessao, contaId).send({ versao, ...mudanca });
}

const DE_CORRENTE = ARQUIVO_A.replace('<ACCTID>', '<ACCTTYPE>CHECKING\n<ACCTID>');
const DESATUALIZADA = '409 previa_desatualizada';
const CORTE = { dataSaldoInicial: '2026-12-06' };
const SALDO = { saldoInicial: '50.00' };
const APLICACAO = { tipo: 'aplicacao', bancoCodigo: '999', agencia: '0001', conta: '12345-6' };
const CAIXA = { tipo: 'caixa', bancoCodigo: null, agencia: null, conta: null };

describe('confirmar e mudar a conta', () => {
  it.each([
    ['corte', CORTE, DESATUALIZADA],
    ['tipo que o arquivo desmente', APLICACAO, DESATUALIZADA],
    ['tipo caixa', CAIXA, '422 conta_nao_aceita_extrato'],
    ['saldo inicial', SALDO, '200'],
  ])('%s antes: a confirmação vê a conta de agora', async (_campo, mudanca, esperado) => {
    const alvo = await comPrevia(bancada, DE_CORRENTE);
    const respostas = await emFila(alvo, await patchDa(alvo, mudanca), na(alvo, 'confirmar', 2));
    expect(respostas).toEqual(['200', esperado]);
    expect(await ativasDa(alvo.cena)).toEqual(esperado === '200' ? CHEIA : VAZIA);
    expect(await auditadas(alvo.id)).toHaveLength(esperado === '200' ? 1 : 0);
  });

  it.each([
    ['corte', CORTE],
    ['tipo', APLICACAO],
    ['saldo inicial', SALDO],
  ])('D48 (c): confirmar antes: %s recusado, a conta já está em uso', async (_campo, mudanca) => {
    const alvo = await comPrevia(bancada);
    const antes = await linhaDa(alvo.cena.contaId);
    const respostas = await emFila(alvo, na(alvo, 'confirmar', 2), await patchDa(alvo, mudanca));
    expect(respostas).toEqual(['200', '422 conta_em_uso']);
    expect(await linhaDa(alvo.cena.contaId)).toEqual(antes);
    expect(await ativasDa(alvo.cena)).toEqual(CHEIA);
  });

  it('D48 (c): desfazer antes libera a mudança', async () => {
    const alvo = await confirmada();
    const respostas = await emFila(alvo, na(alvo, 'desfazer', 3), await patchDa(alvo, CORTE));
    expect(respostas).toEqual(['200', '200']);
  });

  it.each([
    ['inativar', ['200', '422 conta_inativa'], VAZIA],
    ['confirmar', ['200', '200'], CHEIA],
  ])('%s antes', async (antes, esperadas, linhas) => {
    const alvo = await comPrevia(bancada);
    const { app, sessao, contaId } = alvo.cena;
    await mudarConta(contaId, { saldo_inicial: '0.00' }, dono);
    const { versao } = contaDe(await obter(app, sessao, contaId));
    const inativar: Acao = async () => agirNaConta(app, sessao, { id: contaId, acao: 'desativar', versao });
    const confirmar = na(alvo, 'confirmar', 2);
    const respostas =
      antes === 'inativar'
        ? await emFila(alvo, inativar, confirmar)
        : await emFila(alvo, confirmar, inativar);
    expect(respostas).toEqual(esperadas);
    expect(await ativasDa(alvo.cena)).toEqual(linhas);
    expect(await linhaDa(contaId)).toMatchObject({ ativo: false, saldo_atual: '0.00' });
  });
});

describe('contas diferentes', () => {
  it('confirmar numa não espera a outra, e cada uma recebe as suas linhas', async () => {
    const alvo = await comPrevia(bancada);
    const cena = { ...alvo.cena, contaId: alvo.cena.outraContaId };
    const daOutra = { cena, id: await importar(cena, ARQUIVO_A.replace('12345-6', '777-0')) };
    const parada = await comPausa([naConta(alvo.cena)], async ({ pid, soltar }) => {
      const esperando = pedir(alvo, { acao: 'confirmar', versao: 2 });
      await quemEspera(pid);
      // Corte em 01/01/2026: a de 30/11 também é nova.
      expect(resumo(await pedir(daOutra, { acao: 'confirmar', versao: 2 }))).toBe('200');
      expect(await ativasDa(cena)).toEqual({ soma: 31_020, linhas: 5 });
      expect(await ativasDa(alvo.cena)).toEqual(VAZIA);
      await soltar();
      return esperando;
    });
    expect(resumo(parada)).toBe('200');
    expect(await ativasDa(alvo.cena)).toEqual(CHEIA);
    expect((await desfazerOk(alvo.cena, alvo.id)).linhasAnuladas).toBe(4);
    expect(await ativasDa(cena)).toEqual({ soma: 31_020, linhas: 5 });
  });
});
