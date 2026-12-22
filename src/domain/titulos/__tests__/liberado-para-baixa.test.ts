import { describe, expect, it } from 'vitest';
import { exigirLiberadoParaBaixa } from '../liberado-para-baixa.js';
import type { StatusDoTitulo } from '../titulo.maquina.js';
import { capturarRegra } from './apoio.js';

describe('exigirLiberadoParaBaixa (RN-09)', () => {
  it.each<StatusDoTitulo>(['aguardando_aprovacao', 'rejeitado'])('%s → 422 aprovacao_pendente', (status) => {
    const erro = capturarRegra(() => {
      exigirLiberadoParaBaixa(status);
    });
    expect([erro.status, erro.codigo, erro.detalhes]).toEqual([422, 'aprovacao_pendente', { status }]);
  });

  it.each<StatusDoTitulo>(['aberto', 'liquidado', 'cancelado'])('%s não é recusado aqui', (status) => {
    expect(() => {
      exigirLiberadoParaBaixa(status);
    }).not.toThrow();
  });
});
