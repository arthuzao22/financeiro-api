// S2.8 · peças sem banco: DTO, payload do evento `notificacao.criar` e validadores das rotas.
import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import { PayloadDeNotificacao } from '../eventos/eventos-de-notificacoes.js';
import { NotificacaoMapper } from '../mappers/notificacao.mapper.js';
import { ListarNotificacoesValidator } from '../validators/listar-notificacoes.validator.js';
import { MarcarTodasValidator } from '../validators/marcar-todas.validator.js';

const USUARIO = '0193b3a0-0000-7000-8000-000000000001';

describe('NotificacaoMapper', () => {
  const gravada = {
    id: '0193b3a0-0000-7000-8000-0000000000aa',
    organizacaoId: null,
    tipo: 'aviso',
    titulo: 'Título',
    corpo: null,
    dados: { tituloId: 'x', deduplicacao: 'outbox:1' },
    lidaEm: null,
    criadaEm: new Date('2026-12-16T10:00:00.000Z'),
  };

  it('datas em ISO, lidaEm null quando não lida, sem a chave de deduplicação em dados', () => {
    expect(new NotificacaoMapper().paraDto(gravada)).toEqual({
      id: gravada.id,
      tipo: 'aviso',
      titulo: 'Título',
      corpo: null,
      dados: { tituloId: 'x' },
      organizacaoId: null,
      criadaEm: '2026-12-16T10:00:00.000Z',
      lidaEm: null,
    });
  });

  it('lidaEm em ISO quando lida', () => {
    const lida = { ...gravada, lidaEm: new Date('2026-12-16T11:00:00.000Z') };
    expect(new NotificacaoMapper().paraDto(lida).lidaEm).toBe('2026-12-16T11:00:00.000Z');
  });
});

describe('PayloadDeNotificacao', () => {
  const minimo = { usuarioIds: [USUARIO], tipo: 'aprovacao_pendente', titulo: ' Aprovar ' };

  it('aceita o mínimo e completa corpo e dados', () => {
    expect(PayloadDeNotificacao.parse(minimo)).toEqual({
      usuarioIds: [USUARIO],
      tipo: 'aprovacao_pendente',
      titulo: 'Aprovar',
      corpo: null,
      dados: {},
    });
  });

  it.each([
    ['sem usuários', { ...minimo, usuarioIds: [] }],
    ['tipo fora do snake_case', { ...minimo, tipo: 'Aprovação' }],
    ['título vazio', { ...minimo, titulo: '  ' }],
    ['campo reservado em dados', { ...minimo, dados: { deduplicacao: 'x' } }],
    ['valor não texto em dados', { ...minimo, dados: { n: 1 } }],
    ['campo a mais', { ...minimo, extra: true }],
    ['organizacaoId inválido', { ...minimo, organizacaoId: 'x' }],
  ])('recusa %s', (_caso, payload) => {
    expect(PayloadDeNotificacao.safeParse(payload).success).toBe(false);
  });
});

describe('validadores de /notificacoes', () => {
  it('listar: somenteNaoLidas vira booleano (padrão false) e o limite tem padrão', () => {
    const validador = new ListarNotificacoesValidator();
    expect(validador.validar({})).toMatchObject({ somenteNaoLidas: false, limite: 50 });
    expect(validador.validar({ somenteNaoLidas: 'true' }).somenteNaoLidas).toBe(true);
    expect(() => validador.validar({ somenteNaoLidas: 'sim' })).toThrow(ErroValidacao);
    expect(() => validador.validar({ outro: '1' })).toThrow(ErroValidacao);
  });

  it('marcar todas: ate opcional em date-time; campo a mais é recusado', () => {
    const validador = new MarcarTodasValidator();
    expect(validador.validar({})).toEqual({});
    expect(validador.validar({ ate: '2026-12-16T10:00:00-03:00' }).ate).toBe('2026-12-16T10:00:00-03:00');
    expect(() => validador.validar({ ate: '2026-12-16' })).toThrow(ErroValidacao);
    expect(() => validador.validar({ todas: true })).toThrow(ErroValidacao);
  });
});
