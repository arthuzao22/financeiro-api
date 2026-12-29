import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import { JANELA_PADRAO_EM_DIAS } from './pesos-da-conciliacao.js';

/** Um dia e um valor com sinal: as linhas do extrato iguais nos dois disputam as mesmas candidatas. */
export interface AlvoDaConciliacao {
  readonly data: DataDeNegocio;
  readonly valor: Dinheiro;
}

export const chaveDoAlvo = ({ data, valor }: AlvoDaConciliacao): string =>
  `${data.paraTexto()}|${String(valor.centavos)}`;

export function semRepetir(alvos: readonly AlvoDaConciliacao[]): readonly AlvoDaConciliacao[] {
  return [...new Map(alvos.map((alvo) => [chaveDoAlvo(alvo), alvo])).values()];
}

const DESLOCAMENTOS = Array.from(
  { length: JANELA_PADRAO_EM_DIAS + 1 + JANELA_PADRAO_EM_DIAS },
  (_, indice) => indice - JANELA_PADRAO_EM_DIAS,
);

/** O mesmo valor em todos os dias da janela de cada alvo, sem repetir. */
export function naJanelaDe(alvos: readonly AlvoDaConciliacao[]): readonly AlvoDaConciliacao[] {
  return semRepetir(
    alvos.flatMap(({ data, valor }) => DESLOCAMENTOS.map((dias) => ({ data: data.somarDias(dias), valor }))),
  );
}
