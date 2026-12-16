import { describe, expect, it } from 'vitest';
import { PoliticaDeAvisoDeCadastro } from '../politica-de-aviso-de-cadastro.js';

const politica = new PoliticaDeAvisoDeCadastro();

describe('PoliticaDeAvisoDeCadastro (S2.5: 5 avisos do autocadastro por destinatário em 24 h)', () => {
  it('a janela começa 24 h antes de agora', () => {
    const agora = new Date('2026-12-15T12:00:00.000Z');
    expect(politica.inicioDaJanela(agora).toISOString()).toBe('2026-12-14T12:00:00.000Z');
  });

  it('envia até o 5º pedido da janela (contando o atual); do 6º em diante, não', () => {
    expect([1, 4, 5, 6, 50].map((pedidos) => politica.podeEnviar(pedidos))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(politica.maximoPorDia).toBe(5);
  });
});
