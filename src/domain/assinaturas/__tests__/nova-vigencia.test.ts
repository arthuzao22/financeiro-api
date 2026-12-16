import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/errors/index.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import type { AssinaturaDatada, Fechamento } from '../assinatura-datada.js';
import {
  NovaVigencia,
  type AplicadorDeVigencia,
  type PedidoDeVigencia,
  type UltimaVersao,
} from '../nova-vigencia.js';
import { Vigencia } from '../vigencia.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const HOJE = '2026-12-15';

type Resultado = { tipo: 'criar'; anterior: string | null } | { tipo: 'alterar'; id: string };

const aplicador: AplicadorDeVigencia<Resultado> = {
  criar: (anterior: Fechamento | null) => ({
    tipo: 'criar',
    anterior: anterior === null ? null : `${anterior.id}@${anterior.vigenteAte.paraTexto()}`,
  }),
  alterar: (id) => ({ tipo: 'alterar', id }),
};

function ultima(de: string, ate: string | null = null, planoId = 'p1'): UltimaVersao {
  return { id: 'u', planoId, vigencia: Vigencia.deTextos(de, ate) };
}

function pedido(campos: Partial<PedidoDeVigencia> = {}): PedidoDeVigencia {
  return {
    vigenteDe: data(HOJE),
    hoje: data(HOJE),
    planoId: 'p1',
    planoAtivo: true,
    ultima: null,
    assinaturasDoGrupo: [],
    ...campos,
  };
}

function decidir(campos: Partial<PedidoDeVigencia>): Resultado {
  return new NovaVigencia().decidir(pedido(campos)).aplicar(aplicador);
}

function codigoDe(acao: () => unknown): { codigo: string; status: number } {
  try {
    acao();
  } catch (erro) {
    if (erro instanceof AppError) return { codigo: erro.codigo, status: erro.status };
    throw erro;
  }
  throw new Error('deveria ter lançado');
}

describe('NovaVigencia (D39 c)', () => {
  it('sem assinatura: cria sem anterior', () => {
    expect(decidir({})).toEqual({ tipo: 'criar', anterior: null });
  });

  it('vigenteDe antes de hoje → 422 vigencia_no_passado', () => {
    expect(codigoDe(() => decidir({ vigenteDe: data('2026-12-14') }))).toEqual({
      codigo: 'vigencia_no_passado',
      status: 422,
    });
  });

  it('a última começa depois → 409 vigencia_retroativa', () => {
    const resultado = codigoDe(() =>
      decidir({ ultima: ultima('2027-01-01'), vigenteDe: data('2026-12-20') }),
    );
    expect(resultado).toEqual({ codigo: 'vigencia_retroativa', status: 409 });
  });

  it('a última começa no mesmo dia → troca as condições', () => {
    expect(decidir({ ultima: ultima('2027-01-01'), vigenteDe: data('2027-01-01') })).toEqual({
      tipo: 'alterar',
      id: 'u',
    });
  });

  it('a última está aberta → fecha na véspera (virada de ano)', () => {
    expect(decidir({ ultima: ultima('2026-01-01'), vigenteDe: data('2027-01-01') })).toEqual({
      tipo: 'criar',
      anterior: 'u@2026-12-31',
    });
  });

  it('virada para março: a anterior fecha em 28/02 (29/02 em ano bissexto)', () => {
    expect(decidir({ ultima: ultima('2026-01-01'), vigenteDe: data('2027-03-01') })).toMatchObject({
      anterior: 'u@2027-02-28',
    });
    expect(decidir({ ultima: ultima('2026-01-01'), vigenteDe: data('2028-03-01') })).toMatchObject({
      anterior: 'u@2028-02-29',
    });
  });

  it('a última termina em vigenteDe ou depois → também fecha na véspera', () => {
    const fechada = ultima('2026-01-01', '2027-01-31');
    expect(decidir({ ultima: fechada, vigenteDe: data('2027-01-31') })).toEqual({
      tipo: 'criar',
      anterior: 'u@2027-01-30',
    });
  });

  it('a última já terminou antes de vigenteDe → cria sem fechar nada', () => {
    const fechada = ultima('2026-01-01', '2026-12-31');
    expect(decidir({ ultima: fechada, vigenteDe: data('2027-01-01') })).toEqual({
      tipo: 'criar',
      anterior: null,
    });
  });

  it('L2: plano inativo só recusa quando o plano muda', () => {
    const inativo = { planoAtivo: false, planoId: 'p2' };
    expect(codigoDe(() => decidir(inativo))).toEqual({ codigo: 'plano_inativo', status: 422 });
    expect(codigoDe(() => decidir({ ...inativo, ultima: ultima('2026-01-01') }))).toEqual({
      codigo: 'plano_inativo',
      status: 422,
    });
    const mesmoPlano = { ...inativo, ultima: ultima('2026-12-15', null, 'p2') };
    expect(decidir(mesmoPlano)).toEqual({ tipo: 'alterar', id: 'u' });
  });

  it('T2: assinatura do grupo que alcança vigenteDe → 409 empresa_coberta_pelo_grupo', () => {
    const doGrupo = (de: string, ate: string | null): AssinaturaDatada => ({
      id: 'g',
      vigencia: Vigencia.deTextos(de, ate),
    });
    const agendada = { assinaturasDoGrupo: [doGrupo('2027-03-01', null)] };
    expect(codigoDe(() => decidir(agendada))).toEqual({ codigo: 'empresa_coberta_pelo_grupo', status: 409 });
    const terminaAntes = {
      assinaturasDoGrupo: [doGrupo('2026-01-01', '2027-01-31')],
      vigenteDe: data('2027-02-01'),
    };
    expect(decidir(terminaAntes)).toEqual({ tipo: 'criar', anterior: null });
    const terminaNoDia = {
      assinaturasDoGrupo: [doGrupo('2026-01-01', '2027-02-01')],
      vigenteDe: data('2027-02-01'),
    };
    expect(codigoDe(() => decidir(terminaNoDia)).codigo).toBe('empresa_coberta_pelo_grupo');
  });
});
