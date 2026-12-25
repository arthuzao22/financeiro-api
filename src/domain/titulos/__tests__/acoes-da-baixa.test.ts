import { describe, expect, it } from 'vitest';
import type { AtorDaTransicao } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import { acoesDaBaixa } from '../acoes-da-baixa.js';
import { STATUS_DO_TITULO } from '../titulo.maquina.js';

function atorCom(...permissoes: Permissao[]): AtorDaTransicao {
  return { usuarioId: 'u', pode: (permissao) => permissoes.includes(permissao) };
}

describe('D78 (b, c): acoesDaBaixa', () => {
  it.each(STATUS_DO_TITULO)('título %s: anexar_comprovante, menos no cancelado', (status) => {
    const esperadas = status === 'cancelado' ? [] : ['anexar_comprovante'];
    expect(acoesDaBaixa(status, atorCom('titulos.editar', 'baixas.registrar'))).toEqual(esperadas);
  });

  it('sem uma das duas permissões → vazia', () => {
    expect(acoesDaBaixa('liquidado', atorCom('titulos.editar', 'titulos.ver'))).toEqual([]);
    expect(acoesDaBaixa('liquidado', atorCom('baixas.registrar', 'titulos.ver'))).toEqual([]);
    expect(acoesDaBaixa('liquidado', atorCom())).toEqual([]);
  });
});
