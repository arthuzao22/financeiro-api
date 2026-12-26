// Apoio do `maximo` da prévia ao pagar (S6.5b2): a prévia contra a baixa, no centavo, pela rota.
import { expect } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { preverOk, type Previa } from './apoio-da-previa.js';
import { corpoDe, DIA_11, recusaDe, type Sala } from './apoio-do-teto.js';
import { pagarOk, recusada, type TituloDaCena } from './cenario-da-rota-de-baixas.js';

const centavosDe = (texto: string): bigint => Dinheiro.deTexto(texto).centavos;

/** A mesma baixa da prévia, com outra soma de multa e juros. */
export const comEncargos = (
  { versao, parcelaId, dataEfetiva, principal }: Previa,
  encargos: bigint,
): object => corpoDe(centavosDe(principal), encargos, { versao, parcelaId, dataEfetiva });

export interface MaximoEsperado {
  readonly consulta?: object;
  readonly maximo: bigint;
  /** Da recusa um centavo acima. */
  readonly limite: bigint;
  readonly jaPago?: bigint;
  readonly total?: bigint;
}

/** A prévia dá `maximo`; um centavo acima é 422, sem gravar nada; com ele, paga. Devolve a prévia. */
export async function noMaximo(sala: Sala, titulo: TituloDaCena, esperado: MaximoEsperado): Promise<Previa> {
  const { consulta = { dataEfetiva: DIA_11 }, maximo, limite, jaPago = 0n, total } = esperado;
  const previa = await preverOk(sala, titulo, consulta);
  expect(centavosDe(previa.limite?.maximo ?? '')).toBe(maximo);
  const recusa = await recusada(sala, { titulo, corpo: comEncargos(previa, maximo + 1n) });
  const informado = jaPago + maximo + 1n;
  expect(recusa).toEqual(recusaDe({ limite, informado, ...(total !== undefined && { total }) }));
  await pagarOk(sala, titulo, comEncargos(previa, maximo));
  return previa;
}
