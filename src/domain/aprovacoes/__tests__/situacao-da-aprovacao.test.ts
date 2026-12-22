import { describe, expect, it } from 'vitest';
import { situacaoDaAprovacao, type AprovacaoDoTitulo } from '../situacao-da-aprovacao.js';

const APROVADO_EM = new Date('2027-01-10T12:00:00.000Z');

const caso = (
  solicitacao: AprovacaoDoTitulo['solicitacao'],
  titulo: AprovacaoDoTitulo['titulo'],
  aprovadoEm: Date | null = null,
): AprovacaoDoTitulo => ({ solicitacao, titulo, aprovadoEm });

describe('situacaoDaAprovacao', () => {
  it.each([
    [caso('pendente', 'aguardando_aprovacao'), 'pendente'],
    [caso('rejeitada', 'rejeitado'), 'rejeitada'],
    [caso('aprovada', 'aberto', APROVADO_EM), 'aprovada'],
    [caso('aprovada', 'liquidado', APROVADO_EM), 'aprovada'],
    [caso('aprovada', 'aberto'), null],
    [caso('dispensada', 'aberto'), null],
    [caso('substituida', 'aguardando_aprovacao'), null],
    [caso('cancelada', 'cancelado'), null],
    [caso('aprovada', 'cancelado', APROVADO_EM), null],
    [caso('rejeitada', 'cancelado'), null],
  ])('%o → %s', (dados, esperada) => {
    expect(situacaoDaAprovacao(dados)).toBe(esperada);
  });
});
