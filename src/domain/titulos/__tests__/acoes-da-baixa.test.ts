import { describe, expect, it } from 'vitest';
import type { AtorDaTransicao } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import { acoesDaBaixa } from '../acoes-da-baixa.js';
import { STATUS_DO_TITULO } from '../titulo.maquina.js';

function atorCom(...permissoes: Permissao[]): AtorDaTransicao {
  return { usuarioId: 'u', pode: (permissao) => permissoes.includes(permissao) };
}

const VIVA = { statusDoTitulo: 'liquidado', estornada: false, conciliada: false } as const;

describe('D78 (b, c): acoesDaBaixa', () => {
  it.each(STATUS_DO_TITULO)('título %s: anexar_comprovante, menos no cancelado', (status) => {
    const esperadas = status === 'cancelado' ? [] : ['anexar_comprovante'];
    for (const estornada of [false, true]) {
      expect(
        acoesDaBaixa(
          { ...VIVA, statusDoTitulo: status, estornada },
          atorCom('titulos.editar', 'baixas.registrar'),
        ),
      ).toEqual(esperadas);
    }
  });

  it('sem uma das duas permissões → vazia', () => {
    expect(acoesDaBaixa(VIVA, atorCom('titulos.editar', 'titulos.ver'))).toEqual([]);
    expect(acoesDaBaixa(VIVA, atorCom('baixas.registrar', 'titulos.ver'))).toEqual([]);
    expect(acoesDaBaixa(VIVA, atorCom())).toEqual([]);
  });
});

describe('D83 (n): estornar', () => {
  it('com baixas.estornar e titulos.ver, só na baixa que ainda vale', () => {
    const quemEstorna = atorCom('baixas.estornar', 'titulos.ver');
    expect(acoesDaBaixa(VIVA, quemEstorna)).toEqual(['estornar']);
    expect(acoesDaBaixa({ ...VIVA, estornada: true }, quemEstorna)).toEqual([]);
    expect(acoesDaBaixa(VIVA, atorCom('baixas.estornar'))).toEqual([]);
    expect(acoesDaBaixa(VIVA, atorCom('titulos.ver', 'baixas.registrar'))).toEqual([]);
  });

  it('D83 (k): a conciliada perde só o estornar', () => {
    const todas = atorCom('baixas.estornar', 'titulos.ver', 'titulos.editar', 'baixas.registrar');
    expect(acoesDaBaixa(VIVA, todas)).toEqual(['anexar_comprovante', 'estornar']);
    expect(acoesDaBaixa({ ...VIVA, conciliada: true }, todas)).toEqual(['anexar_comprovante']);
  });
});
