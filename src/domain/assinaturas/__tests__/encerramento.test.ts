import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/errors/index.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import type { AssinaturaDatada } from '../assinatura-datada.js';
import { Encerramento } from '../encerramento.js';
import { Vigencia } from '../vigencia.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const assinatura = (id: string, de: string, ate: string | null = null): AssinaturaDatada => ({
  id,
  vigencia: Vigencia.deTextos(de, ate),
});
const HOJE = data('2026-12-15');

function encerrar(ate: string, assinaturas: readonly AssinaturaDatada[]): string {
  const fechamento = new Encerramento().planejar({ hoje: HOJE, ate: data(ate), assinaturas });
  return `${fechamento.id}@${fechamento.vigenteAte.paraTexto()}`;
}

function erroDe(acao: () => unknown): { codigo: string; status: number } {
  try {
    acao();
  } catch (erro) {
    if (erro instanceof AppError) return { codigo: erro.codigo, status: erro.status };
    throw erro;
  }
  throw new Error('deveria ter lançado');
}

describe('Encerramento (D39 2)', () => {
  it('fecha a aberta em ate (hoje vale)', () => {
    expect(encerrar('2026-12-15', [assinatura('a', '2026-01-01')])).toBe('a@2026-12-15');
    expect(encerrar('2027-02-28', [assinatura('a', '2026-01-01')])).toBe('a@2027-02-28');
  });

  it('ate antes de hoje → 422 encerramento_invalido', () => {
    expect(erroDe(() => encerrar('2026-12-14', [assinatura('a', '2026-01-01')]))).toEqual({
      codigo: 'encerramento_invalido',
      status: 422,
    });
  });

  it('L1: ate antes do início de uma agendada → 422 encerramento_invalido', () => {
    expect(erroDe(() => encerrar('2026-12-20', [assinatura('a', '2027-01-01')])).codigo).toBe(
      'encerramento_invalido',
    );
  });

  it('nenhuma que alcance hoje → 409 sem_assinatura_vigente', () => {
    expect(erroDe(() => encerrar('2026-12-20', []))).toEqual({
      codigo: 'sem_assinatura_vigente',
      status: 409,
    });
    const vencida = [assinatura('a', '2026-01-01', '2026-12-14')];
    expect(erroDe(() => encerrar('2026-12-20', vencida)).codigo).toBe('sem_assinatura_vigente');
  });

  it('L3: com fim definido, só antecipar', () => {
    const comFim = [assinatura('a', '2026-01-01', '2027-01-31')];
    expect(encerrar('2027-01-30', comFim)).toBe('a@2027-01-30');
    expect(erroDe(() => encerrar('2027-01-31', comFim))).toEqual({
      codigo: 'transicao_invalida',
      status: 409,
    });
    expect(erroDe(() => encerrar('2027-03-01', comFim)).codigo).toBe('transicao_invalida');
  });

  it('com a atual fechada e a próxima começando antes de ate, fecha a mais recente', () => {
    const duas = [assinatura('a', '2026-01-01', '2026-12-20'), assinatura('b', '2026-12-21')];
    expect(encerrar('2027-01-15', duas)).toBe('b@2027-01-15');
  });
});
