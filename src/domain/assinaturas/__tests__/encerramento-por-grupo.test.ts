import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/errors/index.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import type { AssinaturaDatada } from '../assinatura-datada.js';
import { EncerramentoPorGrupo, type PedidoDeEncerramentoPorGrupo } from '../encerramento-por-grupo.js';
import { Vigencia } from '../vigencia.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const assinatura = (id: string, de: string, ate: string | null = null): AssinaturaDatada => ({
  id,
  vigencia: Vigencia.deTextos(de, ate),
});

function planejar(pedido: PedidoDeEncerramentoPorGrupo): { ate: string; fechados: string[] } | null {
  const plano = new EncerramentoPorGrupo().planejar(pedido);
  if (plano === null) return null;
  return {
    ate: plano.ate.paraTexto(),
    fechados: plano.fechamentos.map((f) => `${f.id}:${f.vigenteAteAnterior?.paraTexto() ?? 'aberta'}`),
  };
}

describe('EncerramentoPorGrupo (P-16, D39 3)', () => {
  const propria = assinatura('a', '2026-01-01');

  it('grupo sem assinatura que alcance hoje: nada muda', () => {
    const pedido = {
      hoje: data('2026-12-15'),
      proprias: [propria],
      assinaturasDoGrupo: [assinatura('g', '2025-01-01', '2026-12-14')],
    };
    expect(planejar(pedido)).toBeNull();
  });

  it('grupo vigente: a própria fecha no fim do mês', () => {
    const pedido = {
      hoje: data('2026-12-15'),
      proprias: [propria],
      assinaturasDoGrupo: [assinatura('g', '2026-12-15')],
    };
    expect(planejar(pedido)).toEqual({ ate: '2026-12-31', fechados: ['a:aberta'] });
  });

  it('fevereiro: 2027-02-28 e 2028-02-29', () => {
    const grupo = [assinatura('g', '2020-01-01')];
    expect(planejar({ hoje: data('2027-02-10'), proprias: [propria], assinaturasDoGrupo: grupo })?.ate).toBe(
      '2027-02-28',
    );
    expect(planejar({ hoje: data('2028-02-10'), proprias: [propria], assinaturasDoGrupo: grupo })?.ate).toBe(
      '2028-02-29',
    );
  });

  it('grupo agendado em 2027-03-01, entrada em 15/12: ate = 2027-02-28', () => {
    const pedido = {
      hoje: data('2026-12-15'),
      proprias: [propria],
      assinaturasDoGrupo: [assinatura('g', '2027-03-01')],
    };
    expect(planejar(pedido)).toEqual({ ate: '2027-02-28', fechados: ['a:aberta'] });
  });

  it('dia 31: hoje 2027-01-31 → ate 2027-01-31', () => {
    const pedido = {
      hoje: data('2027-01-31'),
      proprias: [propria],
      assinaturasDoGrupo: [assinatura('g', '2026-01-01')],
    };
    expect(planejar(pedido)?.ate).toBe('2027-01-31');
  });

  it('L4: o hoje é o do fuso da empresa (Manaus às 2026-12-16T03:30Z = 15/12)', () => {
    const hoje = DataDeNegocio.hoje(new Date('2026-12-16T03:30:00Z'), 'America/Manaus');
    const proximoMes = DataDeNegocio.hoje(new Date('2027-01-01T03:30:00Z'), 'America/Manaus');
    const grupo = [assinatura('g', '2026-01-01')];
    expect(hoje.paraTexto()).toBe('2026-12-15');
    expect(planejar({ hoje: proximoMes, proprias: [propria], assinaturasDoGrupo: grupo })?.ate).toBe(
      '2026-12-31',
    );
  });

  it('própria que termina até ate não muda; a que termina depois fecha em ate', () => {
    const pedido = {
      hoje: data('2026-12-15'),
      proprias: [
        assinatura('curta', '2026-01-01', '2026-12-20'),
        assinatura('longa', '2026-12-21', '2027-06-30'),
      ],
      assinaturasDoGrupo: [assinatura('g', '2026-12-15')],
    };
    expect(planejar(pedido)).toEqual({ ate: '2026-12-31', fechados: ['longa:2027-06-30'] });
  });

  it('própria agendada depois de ate → 409 assinatura_propria_agendada', () => {
    const pedido = {
      hoje: data('2026-12-15'),
      proprias: [assinatura('b', '2027-02-01')],
      assinaturasDoGrupo: [assinatura('g', '2026-12-15')],
    };
    try {
      planejar(pedido);
      expect.unreachable();
    } catch (erro) {
      expect(erro).toBeInstanceOf(AppError);
      expect(erro).toMatchObject({ codigo: 'assinatura_propria_agendada', status: 409 });
    }
  });
});
