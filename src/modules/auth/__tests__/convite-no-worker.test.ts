// S1.7 · convite no worker: evento do outbox só com ids, destino que enfileira { tipo: 'convite',
// usuarioId, organizacaoId } e o job que repassa a empresa ao preparador do convite.
import { describe, expect, it } from 'vitest';
import { EnviadorDeEmailEmMemoria } from '../../../infra/email/__tests__/enviador-de-email-em-memoria.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import { EnfileiradorEmMemoria } from '../../../infra/jobs/__tests__/enfileirador-em-memoria.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { EnfileirarConvite } from '../eventos/enfileirar-convite.destino.js';
import {
  EVENTO_DE_CONVITE,
  eventoDeConvite,
  PedidoDeEmailDeAuth,
  type TipoDeEmailDeAuth,
} from '../eventos/eventos-de-auth.js';
import { EnviarEmailDeAuth } from '../jobs/enviar-email-de-auth.tarefa.js';
import type { PreparadorDeEmail } from '../jobs/preparador-de-email.js';

const USUARIO = '019b0000-0000-7000-8000-000000000001';
const EMPRESA = '019b0000-0000-7000-8000-000000000002';
const VINCULO = '019b0000-0000-7000-8000-000000000003';
const EMAIL: Email = { para: 'p@teste.local', assunto: 'Convite de "Padaria"', texto: 'link' };

/** Guarda com que usuário e empresa foi chamado. */
class PreparadorQueAnota implements PreparadorDeEmail {
  readonly chamadas: [string, string | undefined][] = [];

  async preparar(usuarioId: string, organizacaoId?: string): Promise<Email | null> {
    await Promise.resolve();
    this.chamadas.push([usuarioId, organizacaoId]);
    return EMAIL;
  }
}

function evento(payload: unknown): EventoDoOutbox {
  return {
    id: 7n,
    organizacaoId: EMPRESA,
    tipo: EVENTO_DE_CONVITE,
    agregadoTipo: 'organizacao_usuario',
    agregadoId: VINCULO,
    payload,
  };
}

describe('eventoDeConvite', () => {
  it('evento da empresa, agregado = vínculo, payload só com os ids', () => {
    expect(eventoDeConvite({ usuarioId: USUARIO, organizacaoId: EMPRESA }, VINCULO)).toEqual({
      organizacaoId: EMPRESA,
      tipo: 'equipe.convite_enviado',
      agregadoTipo: 'organizacao_usuario',
      agregadoId: VINCULO,
      payload: { usuarioId: USUARIO, organizacaoId: EMPRESA },
    });
  });
});

describe('PedidoDeEmailDeAuth (dados do job)', () => {
  it('convite com organizacaoId é aceito', () => {
    const pedido = { tipo: 'convite', usuarioId: USUARIO, organizacaoId: EMPRESA };
    expect(PedidoDeEmailDeAuth.parse(pedido)).toEqual(pedido);
  });

  it.each([
    ['convite sem organizacaoId', { tipo: 'convite', usuarioId: USUARIO }],
    ['redefinicao com organizacaoId', { tipo: 'redefinicao', usuarioId: USUARIO, organizacaoId: EMPRESA }],
    [
      'aviso_bloqueio com organizacaoId',
      { tipo: 'aviso_bloqueio', usuarioId: USUARIO, organizacaoId: EMPRESA },
    ],
    ['organizacaoId fora do formato', { tipo: 'convite', usuarioId: USUARIO, organizacaoId: 'x' }],
  ])('%s → recusado', (_caso, dados) => {
    expect(PedidoDeEmailDeAuth.safeParse(dados).success).toBe(false);
  });

  it('redefinicao sem organizacaoId continua aceito', () => {
    expect(PedidoDeEmailDeAuth.safeParse({ tipo: 'redefinicao', usuarioId: USUARIO }).success).toBe(true);
  });
});

describe('EnfileirarConvite (destino do outbox)', () => {
  it('enfileira { tipo: convite, usuarioId, organizacaoId } com a chave outbox:<id>', async () => {
    const fila = new EnfileiradorEmMemoria();
    await new EnfileirarConvite(fila).entregar(evento({ usuarioId: USUARIO, organizacaoId: EMPRESA }));
    expect(fila.pedidos).toEqual([
      {
        fila: 'auth.enviar-email',
        dados: { tipo: 'convite', usuarioId: USUARIO, organizacaoId: EMPRESA },
        chaveUnica: 'outbox:7',
      },
    ]);
  });

  it('campos a mais no payload não vão para o job', async () => {
    const fila = new EnfileiradorEmMemoria();
    await new EnfileirarConvite(fila).entregar(
      evento({ usuarioId: USUARIO, organizacaoId: EMPRESA, email: 'p@teste.local', token: 'segredo' }),
    );
    expect(fila.pedidos[0]?.dados).toEqual({ tipo: 'convite', usuarioId: USUARIO, organizacaoId: EMPRESA });
  });

  it.each([
    ['sem organizacaoId', { usuarioId: USUARIO }],
    ['sem usuarioId', { organizacaoId: EMPRESA }],
    ['nulo', null],
  ])('payload %s → erro permanente, nada enfileirado', async (_caso, payload) => {
    const fila = new EnfileiradorEmMemoria();
    await expect(new EnfileirarConvite(fila).entregar(evento(payload))).rejects.toThrow(
      ErroPermanenteDoEvento,
    );
    expect(fila.pedidos).toEqual([]);
  });
});

describe('EnviarEmailDeAuth com o convite', () => {
  it('repassa a empresa ao preparador do convite e envia o e-mail dele', async () => {
    const convite = new PreparadorQueAnota();
    const enviador = new EnviadorDeEmailEmMemoria();
    const preparadores = new Map<TipoDeEmailDeAuth, PreparadorDeEmail>([['convite', convite]]);
    const tarefa = new EnviarEmailDeAuth(preparadores, enviador, { tentativas: 3, intervaloSegundos: 150 });

    await tarefa.executar({ tipo: 'convite', usuarioId: USUARIO, organizacaoId: EMPRESA });

    expect(convite.chamadas).toEqual([[USUARIO, EMPRESA]]);
    expect(enviador.enviados).toEqual([EMAIL]);
  });

  it('{ tipo: convite } sem organizacaoId é recusado antes de preparar', async () => {
    const convite = new PreparadorQueAnota();
    const enviador = new EnviadorDeEmailEmMemoria();
    const preparadores = new Map<TipoDeEmailDeAuth, PreparadorDeEmail>([['convite', convite]]);
    const tarefa = new EnviarEmailDeAuth(preparadores, enviador, { tentativas: 3, intervaloSegundos: 150 });

    await expect(tarefa.executar({ tipo: 'convite', usuarioId: USUARIO })).rejects.toThrow();

    expect(convite.chamadas).toEqual([]);
    expect(enviador.enviados).toEqual([]);
  });
});
