// S7.F1 · quem perde o acesso enquanto a ação espera a conta não confirma, não descarta nem desfaz a importação.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { perdasDeAcesso } from '../../auth/__tests__/perdas-de-acesso.js';
import { type Comando, comPausa, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { comPrevia, type NaCena, pedir, resumo, retratoDa } from './apoio-das-acoes.js';
import {
  type AcaoNaRota,
  aceitarTudo,
  type Bancada,
  encerrarBancadas,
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

const naConta = ({ cena }: NaCena): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [cena.contaId],
];

async function confirmada(): Promise<NaCena> {
  const alvo = await comPrevia(bancada);
  await aceitarTudo(alvo.cena, alvo.id);
  return alvo;
}

describe.each<AcaoNaRota>(['confirmar', 'descartar', 'desfazer'])('acesso perdido ao %s', (acao) => {
  it.each(perdasDeAcesso('extratos.importar'))('%s → 403, e nada gravado', async (_caso, perda, esperado) => {
    const desfazendo = acao === 'desfazer';
    const alvo = desfazendo ? await confirmada() : await comPrevia(bancada);
    const antes = await retratoDa(alvo.cena);
    const resposta = await comPausa([naConta(alvo)], async ({ pid, soltar }) => {
      const pedido = pedir(alvo, { acao, versao: desfazendo ? 3 : 2 });
      await quemEspera(pid);
      await perda(alvo.cena.organizacaoId);
      await soltar();
      return pedido;
    });
    expect(resumo(resposta)).toBe(esperado);
    expect(await retratoDa(alvo.cena)).toEqual(antes);
  });
});
