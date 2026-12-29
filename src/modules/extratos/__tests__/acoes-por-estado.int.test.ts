// S7.4 (QA) · cada estado contra cada ação (cenário 24): o que `acoesPermitidas` diz é o que a rota aceita. Aceita,
// audita uma vez e não mexe na conta nem no livro (RN-01, RN-03); recusada, não grava nada.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { mudarConta } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  ARQUIVO_A,
  cenaDoCorte,
  comPrevia,
  type NaCena,
  pedir,
  recusadaSemGravar,
  resumo,
  retratoDa,
  venceu,
} from './apoio-das-acoes.js';
import {
  type AcaoNaRota,
  aceitarTudo,
  type Bancada,
  criarOk,
  descartarOk,
  desfazerOk,
  encerrarBancadas,
  enviar,
  importar,
  novaBancada,
  previa,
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

async function confirmada(): Promise<NaCena> {
  const alvo = await comPrevia(bancada);
  await aceitarTudo(alvo.cena, alvo.id);
  return alvo;
}

async function processando(): Promise<NaCena> {
  const cena = await cenaDoCorte(bancada);
  const { id } = await criarOk(cena, { arquivoId: await enviar(cena, ARQUIVO_A) });
  return { cena, id };
}

/** Muda o que `comPrevia` ou `confirmada` deixou pronto. */
async function depois(alvo: NaCena, mudanca: (alvo: NaCena) => Promise<unknown>): Promise<NaCena> {
  await mudanca(alvo);
  return alvo;
}

const NAO_CABE = '409 transicao_invalida';
type Resultados = Readonly<Record<AcaoNaRota, string>>;
const FINAL: Resultados = { confirmar: NAO_CABE, descartar: NAO_CABE, desfazer: NAO_CABE };

const CASOS: [string, () => Promise<NaCena>, Resultados][] = [
  ['processando', processando, { ...FINAL, descartar: '200' }],
  ['pronta', async () => comPrevia(bancada), { ...FINAL, confirmar: '200', descartar: '200' }],
  [
    'pronta e vencida',
    async () => depois(await comPrevia(bancada), async ({ id }) => venceu(id)),
    { ...FINAL, confirmar: '422 importacao_expirada', descartar: '200' },
  ],
  [
    'pronta com a conta inativa',
    async () =>
      depois(await comPrevia(bancada), async ({ cena }) => mudarConta(cena.contaId, { ativo: false }, dono)),
    { ...FINAL, confirmar: '422 conta_inativa', descartar: '200' },
  ],
  ['confirmada', confirmada, { ...FINAL, desfazer: '200' }],
  [
    'confirmada com outra aberta',
    async () => depois(await confirmada(), async ({ cena }) => importar(cena, ARQUIVO_A)),
    { ...FINAL, desfazer: '409 importacao_em_andamento' },
  ],
  ['falhou', async () => comPrevia(bancada, 'isto não é um extrato'), FINAL],
  [
    'descartada',
    async () => depois(await comPrevia(bancada), async ({ cena, id }) => descartarOk(cena, id)),
    FINAL,
  ],
  [
    'expirada',
    async () =>
      depois(await comPrevia(bancada), async ({ cena, id }) => {
        await venceu(id);
        await importar(cena, ARQUIVO_A);
      }),
    FINAL,
  ],
  ['desfeita', async () => depois(await confirmada(), async ({ cena, id }) => desfazerOk(cena, id)), FINAL],
];
const ACOES: readonly AcaoNaRota[] = ['confirmar', 'descartar', 'desfazer'];

/** Aceita: uma auditoria, o evento da transição e a conta e o livro iguais. */
async function aceita(alvo: NaCena, acao: AcaoNaRota): Promise<void> {
  const { versao } = (await previa(alvo.cena, alvo.id)).dados;
  const { contas, livro, eventos, auditorias } = await retratoDa(alvo.cena);
  const resposta = await pedir(alvo, { acao, versao });
  expect(resumo(resposta), JSON.stringify(resposta.body)).toBe('200');
  const depoisDela = await retratoDa(alvo.cena);
  expect(depoisDela).toMatchObject({ contas, livro, eventos: Number(eventos) + 1 });
  expect(depoisDela.auditorias).toEqual([auditorias, `importacao.${acao}`].flat());
}

describe('24: acoesPermitidas é o que a rota aceita', () => {
  it.each(CASOS)('%s', async (_estado, montar, resultados) => {
    const alvo = await montar();
    const { versao, acoesPermitidas } = (await previa(alvo.cena, alvo.id)).dados;
    const aceitas = ACOES.filter((acao) => resultados[acao] === '200');
    expect(acoesPermitidas).toEqual(aceitas);
    for (const acao of ACOES.filter((outra) => resultados[outra] !== '200')) {
      await recusadaSemGravar(alvo, { acao, versao }, resultados[acao]);
    }
    for (const acao of ACOES) {
      await recusadaSemGravar(alvo, { acao, versao: versao + 1 }, '409 estado_alterado');
    }
    const [primeira, ...outras] = aceitas;
    if (primeira !== undefined) await aceita(alvo, primeira);
    for (const acao of outras) await aceita(await montar(), acao);
  });
});
