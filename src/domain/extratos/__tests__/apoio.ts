// Apoio dos testes de extrato. Todos os arquivos, contas, nomes e valores dos testes são fictícios.
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import type { ContextoDaLeitura, ExtratoLido, ResultadoDaLeitura } from '../leitor-de-extrato.js';

export const dia = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
export const centavos = (valor: bigint): Dinheiro => Dinheiro.deCentavos(valor);

export const CONTEXTO: ContextoDaLeitura = {
  hoje: dia('2026-12-26'),
  corte: dia('2026-12-01'),
  conta: { tipo: 'banco', agencia: '0001', numero: '12345-6' },
};

export function lido(resultado: ResultadoDaLeitura): ExtratoLido {
  if (resultado.tipo === 'recusado') throw new Error(`Recusado: ${JSON.stringify(resultado)}`);
  return resultado;
}

/** Código da recusa e, se houver, os erros como `linha:campo:codigo`. */
export function recusa(resultado: ResultadoDaLeitura): readonly string[] {
  if (resultado.tipo === 'lido') throw new Error('Esperava recusa, mas leu.');
  const erros = resultado.erros.map((erro) => `${String(erro.linha)}:${erro.campo ?? ''}:${erro.codigo}`);
  return [resultado.codigo, ...erros];
}

export const valores = (extrato: ExtratoLido): readonly bigint[] =>
  extrato.lancamentos.map(({ valor }) => valor.centavos);

export const motivos = (extrato: ExtratoLido): readonly string[] =>
  extrato.ignoradas.map(({ motivo }) => motivo);

/** Um arquivo hostil lido em tempo quadrático levaria muitos minutos; em tempo linear, poucos segundos. */
export const PRAZO_DO_HOSTIL_MS = 30_000;
export const CINCO_MB = 5 * 1_048_576;
