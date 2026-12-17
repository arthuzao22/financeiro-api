import { DataDeNegocio } from '../valores/data-de-negocio.js';
import { recusarLinha } from './dados-da-linha.js';

const SEM_VENCIMENTO = 0;
const PRIMEIRO_FATOR = 1000;
/** O fator vai de 1000 a 9999 e recomeça: 9000 dias por ciclo. */
const DIAS_DO_CICLO = 9000;
/** Fator 1000 do primeiro ciclo (o segundo começa em 2025-02-22). */
const BASE_DO_PRIMEIRO_CICLO = DataDeNegocio.deTexto('2000-07-03');

/**
 * Vencimento do boleto pelo fator (D50 d). `0000` → sem vencimento; `0001`–`0999` → recusa.
 * Senão, a data do fator no ciclo mais próximo de `hoje` (ciclos a partir de 2000-07-03, cada um de
 * 9000 dias; empate → o ciclo anterior). `hoje` vem de fora, no fuso da empresa (domínio puro).
 */
export function vencimentoDoFator(fator: string, hoje: DataDeNegocio): DataDeNegocio | null {
  const numero = Number(fator);
  if (numero === SEM_VENCIMENTO) return null;
  if (numero < PRIMEIRO_FATOR) return recusarLinha('fator_de_vencimento');
  const noPrimeiroCiclo = BASE_DO_PRIMEIRO_CICLO.somarDias(numero - PRIMEIRO_FATOR);
  const ciclo = Math.max(0, Math.floor(noPrimeiroCiclo.diasAte(hoje) / DIAS_DO_CICLO));
  const antes = noPrimeiroCiclo.somarDias(ciclo * DIAS_DO_CICLO);
  const depois = antes.somarDias(DIAS_DO_CICLO);
  return Math.abs(hoje.diasAte(depois)) < Math.abs(antes.diasAte(hoje)) ? depois : antes;
}
