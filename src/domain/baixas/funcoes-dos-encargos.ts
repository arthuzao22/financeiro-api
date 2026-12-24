import type { FuncaoDaCategoria } from '../plano-de-contas/funcao-da-categoria.js';
import type { Encargos } from '../titulos/regra-de-encargos.js';
import type { TipoDoTitulo } from '../titulos/titulo.maquina.js';
import type { Dinheiro } from '../valores/dinheiro.js';

/** Os componentes da baixa que têm categoria própria: o principal segue o rateio do título. */
export const COMPONENTES_DOS_ENCARGOS = ['juros', 'multa', 'desconto'] as const;
export type ComponenteDosEncargos = (typeof COMPONENTES_DOS_ENCARGOS)[number];

/** D44 (c), D47 (b): a função que diz a categoria de cada encargo. */
const FUNCOES: Readonly<Record<TipoDoTitulo, Readonly<Record<ComponenteDosEncargos, FuncaoDaCategoria>>>> = {
  pagar: { juros: 'juros_pagos', multa: 'multa_paga', desconto: 'desconto_obtido' },
  receber: { juros: 'juros_recebidos', multa: 'multa_recebida', desconto: 'desconto_concedido' },
};

export interface EncargoAClassificar {
  readonly componente: ComponenteDosEncargos;
  readonly funcao: FuncaoDaCategoria;
  readonly valor: Dinheiro;
}

/** Só os encargos maiores que zero, na ordem juros, multa, desconto. */
export function encargosAClassificar(tipo: TipoDoTitulo, encargos: Encargos): EncargoAClassificar[] {
  return COMPONENTES_DOS_ENCARGOS.filter((componente) => !encargos[componente].ehZero()).map(
    (componente) => ({ componente, funcao: FUNCOES[tipo][componente], valor: encargos[componente] }),
  );
}
