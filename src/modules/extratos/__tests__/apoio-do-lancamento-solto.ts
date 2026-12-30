// Apoio da trava de desfazer a importação (S7.8a, RN-07c), sobre a cena da conciliação. Lançamento solto:
// criado pela linha do extrato e desconciliado, continua no livro sem linha. Valores em centavos.
import { expect } from 'vitest';
import { z } from 'zod';
import { estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import {
  conciliarOk,
  desfazerConciliacao,
  desfazerImportacao,
  importacaoDa,
  linhas,
  recusadoSemGravar,
  resumo,
} from '../../conciliacao/__tests__/apoio-da-conciliacao.js';
import { criarOk } from '../../conciliacao/__tests__/apoio-da-criacao.js';
import type { Cena } from '../../conciliacao/__tests__/apoio-das-sugestoes.js';
import type { Comando } from '../../titulos/__tests__/apoio-de-corridas.js';
import { PreviaSchema } from '../openapi/importacoes.respostas.js';
import { ver } from './apoio-das-importacoes.js';

/** Nas duas contas da cena. */
export const SALDO = 10_000_000n;
export const TARIFA = -1_290n;

/** Uma linha, numa importação só dela. */
export const umaLinha = async (cena: Cena, centavos = TARIFA): Promise<string> =>
  (await linhas(cena, centavos))[0] ?? '';

/** Lançada pela linha e desconciliada: continua no livro, sem linha. */
export async function soltaDe(cena: Cena, linhaId: string, corpo: object = {}): Promise<string> {
  const { movimentacao, conciliacao } = await criarOk(cena, linhaId, corpo);
  await desfazerConciliacao(cena, conciliacao.id);
  return movimentacao.id;
}

/** Concilia e desfaz: os dois lados voltam a ficar livres. */
export async function passarPor(
  cena: Cena,
  linhaIds: readonly string[],
  movs: readonly string[],
): Promise<void> {
  const { id } = await conciliarOk(cena, { linhas: linhaIds, movs });
  await desfazerConciliacao(cena, id);
}

/** `acoesPermitidas` da importação que trouxe a linha. */
export async function acoesNa(cena: Cena, linhaId: string): Promise<unknown> {
  const { id } = await importacaoDa(linhaId);
  const resposta = await ver(cena, id);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return z.object({ dados: PreviaSchema }).parse(resposta.body).dados.acoesPermitidas;
}

/** Recusada com este resumo, sem gravar nada, e `desfazer` já não estava na tela. */
export async function recusadaEFora(cena: Cena, linhaId: string, esperado: string): Promise<unknown> {
  expect(await acoesNa(cena, linhaId)).toEqual([]);
  const { status, codigo, detalhes } = await recusadoSemGravar(cena, async () =>
    desfazerImportacao(cena, linhaId),
  );
  expect(`${String(status)} ${codigo}`).toBe(esperado);
  return detalhes;
}

/** Recusada por estes lançamentos, e só por eles. */
export async function presaPor(cena: Cena, linhaId: string, ids: readonly string[]): Promise<void> {
  expect(await recusadaEFora(cena, linhaId, '422 importacao_com_lancamento')).toEqual({
    quantidade: ids.length,
    movimentacaoIds: [...ids].sort(),
  });
}

/** `desfazer` está na tela, e a rota aceita. */
export async function desfeitaOk(cena: Cena, linhaId: string): Promise<void> {
  expect(await acoesNa(cena, linhaId)).toEqual(['desfazer']);
  expect(resumo(await desfazerImportacao(cena, linhaId))).toBe('200');
  expect(await acoesNa(cena, linhaId)).toEqual([]);
}

/** No dia da linha, para o mês fechar em zero. */
export const estornarNoDia = async (cena: Cena, id: string): Promise<unknown> =>
  estornarOk(cena, id, { dataEfetiva: '2026-12-10' });

/** Desfaz a conciliação na transação da pausa, que assim segura a conta: a rota é da S7.8b. */
export const desfazendoNaPausa = ({ usuarioId }: Cena, conciliacaoId: string): Comando[] => [
  [`select set_config('app.usuario_id', $1, true)`, [usuarioId]],
  [
    `update conciliacoes set status = 'desfeita', desfeita_por = $2, versao = versao + 1,
            justificativa_desfazer = 'Linha do outro pagamento' where id = $1`,
    [conciliacaoId, usuarioId],
  ],
];
