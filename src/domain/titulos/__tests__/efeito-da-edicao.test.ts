import { describe, expect, it } from 'vitest';
import { edicaoConsultaAsRegras, efeitoDaEdicaoSensivel, SEM_EFEITO } from '../efeito-da-edicao.js';
import { STATUS_DO_TITULO } from '../titulo.maquina.js';

describe('efeito da edição sensível na aprovação (D60, D61, D64)', () => {
  it('só aberto e aguardando_aprovacao consultam as regras (rejeitado, só no reenvio)', () => {
    expect(STATUS_DO_TITULO.filter(edicaoConsultaAsRegras)).toEqual(['aguardando_aprovacao', 'aberto']);
  });

  it('aberto: com regra abre solicitação e volta para aprovação; sem regra, nada', () => {
    expect(efeitoDaEdicaoSensivel('aberto', true)).toEqual({
      encerrar: null,
      abrir: true,
      transicao: 'voltar_para_aprovacao',
    });
    expect(efeitoDaEdicaoSensivel('aberto', false)).toBe(SEM_EFEITO);
  });

  it('aguardando: com regra reinicia sem mudar o status; sem regra dispensa e abre', () => {
    expect(efeitoDaEdicaoSensivel('aguardando_aprovacao', true)).toEqual({
      encerrar: 'substituir',
      abrir: true,
      transicao: null,
    });
    expect(efeitoDaEdicaoSensivel('aguardando_aprovacao', false)).toEqual({
      encerrar: 'dispensar',
      abrir: false,
      transicao: 'dispensar_aprovacao',
    });
  });

  it('rejeitado: sem efeito, com ou sem regra', () => {
    expect([true, false].map((temRegra) => efeitoDaEdicaoSensivel('rejeitado', temRegra))).toEqual([
      SEM_EFEITO,
      SEM_EFEITO,
    ]);
  });
});
