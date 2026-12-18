import { describe, expect, it } from 'vitest';
import { planejarAgendamento, type AgendamentoDaParcela } from '../agendamento-da-parcela.js';
import { capturarRegra, data } from './apoio.js';

const HOJE = data('2027-03-10');
const C1 = '0190a000-0000-7000-8000-000000000001';
const C2 = '0190a000-0000-7000-8000-000000000002';
const VAZIO: AgendamentoDaParcela = { dataProgramada: null, contaPrevistaId: null };

const emTexto = (plano: ReturnType<typeof planejarAgendamento>): unknown =>
  plano === null ? null : { ...plano, dataProgramada: plano.dataProgramada?.paraTexto() ?? null };

describe('D55: planejarAgendamento', () => {
  it('A1: agenda data e conta numa parcela sem agendamento', () => {
    const plano = planejarAgendamento(
      VAZIO,
      { dataProgramada: data('2027-03-12'), contaPrevistaId: C2 },
      HOJE,
    );
    expect(emTexto(plano)).toEqual({
      dataProgramada: '2027-03-12',
      contaPrevistaId: C2,
      dataMudou: true,
      contaMudou: true,
    });
  });

  it('A2: hoje é aceito', () => {
    expect(emTexto(planejarAgendamento(VAZIO, { dataProgramada: HOJE }, HOJE))).toMatchObject({
      dataProgramada: '2027-03-10',
      dataMudou: true,
      contaMudou: false,
    });
  });

  it('A3: data antes de hoje → 422 data_programada_invalida com detalhes.hoje', () => {
    const erro = capturarRegra(() =>
      planejarAgendamento(VAZIO, { dataProgramada: data('2027-03-09') }, HOJE),
    );
    expect(erro.codigo).toBe('data_programada_invalida');
    expect(erro.detalhes).toEqual({ hoje: '2027-03-10' });
  });

  it('A5: depois do vencimento é aceito (sem teto)', () => {
    expect(planejarAgendamento(VAZIO, { dataProgramada: data('2099-12-31') }, HOJE)).not.toBeNull();
  });

  it('A7: null desagenda e mantém a conta', () => {
    const atual = { dataProgramada: data('2027-03-12'), contaPrevistaId: C2 };
    expect(emTexto(planejarAgendamento(atual, { dataProgramada: null }, HOJE))).toEqual({
      dataProgramada: null,
      contaPrevistaId: C2,
      dataMudou: true,
      contaMudou: false,
    });
  });

  it('A8: desagenda uma data que já passou', () => {
    const atual = { dataProgramada: data('2027-03-08'), contaPrevistaId: null };
    expect(planejarAgendamento(atual, { dataProgramada: null }, HOJE)?.dataMudou).toBe(true);
  });

  it('A9: troca só a conta; a data passada gravada não é reconferida', () => {
    const atual = { dataProgramada: data('2027-03-08'), contaPrevistaId: null };
    expect(emTexto(planejarAgendamento(atual, { contaPrevistaId: C1 }, HOJE))).toEqual({
      dataProgramada: '2027-03-08',
      contaPrevistaId: C1,
      dataMudou: false,
      contaMudou: true,
    });
  });

  it('A10: a mesma data passada reenviada com conta nova passa', () => {
    const atual = { dataProgramada: data('2027-03-08'), contaPrevistaId: null };
    const pedido = { dataProgramada: data('2027-03-08'), contaPrevistaId: C1 };
    expect(planejarAgendamento(atual, pedido, HOJE)?.dataMudou).toBe(false);
  });

  it('A14: sem mudança real → null', () => {
    const atual = { dataProgramada: data('2027-03-12'), contaPrevistaId: C2 };
    const pedido = { dataProgramada: data('2027-03-12'), contaPrevistaId: C2 };
    expect(planejarAgendamento(atual, pedido, HOJE)).toBeNull();
    expect(planejarAgendamento(VAZIO, { dataProgramada: null, contaPrevistaId: null }, HOJE)).toBeNull();
    expect(planejarAgendamento(atual, {}, HOJE)).toBeNull();
  });

  it('null na conta tira a conta', () => {
    const atual = { dataProgramada: null, contaPrevistaId: C2 };
    expect(planejarAgendamento(atual, { contaPrevistaId: null }, HOJE)).toMatchObject({
      contaPrevistaId: null,
      contaMudou: true,
    });
  });
});
