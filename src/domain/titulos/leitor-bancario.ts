import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { dvConfere, modulo10, modulo11Bancario } from './digitos-verificadores.js';
import { recusarLinha, type DadosDaLinha, type LeitorDeLinha } from './dados-da-linha.js';
import { vencimentoDoFator } from './fator-de-vencimento.js';

/** Posições da linha de 47 dígitos: campos 1 a 3 (dados + DV), DV geral e campo 5. */
const CAMPOS = [
  { inicio: 0, dv: 9 },
  { inicio: 10, dv: 20 },
  { inicio: 21, dv: 31 },
] as const;
const DV_GERAL = 32;
const INICIO_DO_CAMPO_5 = 33;
const FIM_DO_FATOR = 37;
const FIM_DO_BANCO = 3;
const FIM_DA_MOEDA = 4;
const MOEDA_REAL = '9';

/** Código de barras de 44 dígitos sem o DV geral: banco + moeda + fator + valor + campo livre. */
function codigoSemDv(linha: string): string {
  const campoLivre = CAMPOS.map((campo, indice) =>
    linha.slice(indice === 0 ? FIM_DA_MOEDA : campo.inicio, campo.dv),
  );
  return `${linha.slice(0, FIM_DA_MOEDA)}${linha.slice(INICIO_DO_CAMPO_5)}${campoLivre.join('')}`;
}

function exigirDigitosVerificadores(linha: string): void {
  const camposConferem = CAMPOS.every((campo) =>
    dvConfere(modulo10, linha.slice(campo.inicio, campo.dv), linha.charAt(campo.dv)),
  );
  if (!camposConferem) recusarLinha('dv_do_campo');
  if (!dvConfere(modulo11Bancario, codigoSemDv(linha), linha.charAt(DV_GERAL))) recusarLinha('dv_geral');
}

/**
 * Boleto bancário (47 dígitos, D50 d): moeda 9; campos 1 a 3 em módulo 10; DV geral em módulo 11
 * sobre o código de barras; fator de vencimento; valor em centavos (0 → sem valor).
 */
export const leitorBancario: LeitorDeLinha = {
  ler(linha: string, hoje: DataDeNegocio): DadosDaLinha {
    if (linha.charAt(FIM_DO_BANCO) !== MOEDA_REAL) recusarLinha('moeda');
    exigirDigitosVerificadores(linha);
    const valor = Dinheiro.deCentavos(BigInt(linha.slice(FIM_DO_FATOR)));
    return {
      tipo: 'bancario',
      banco: linha.slice(0, FIM_DO_BANCO),
      valor: valor.ehZero() ? null : valor,
      vencimento: vencimentoDoFator(linha.slice(INICIO_DO_CAMPO_5, FIM_DO_FATOR), hoje),
    };
  },
};
