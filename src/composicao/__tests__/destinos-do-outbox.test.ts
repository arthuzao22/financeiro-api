import { afterAll, describe, expect, it } from 'vitest';
import { Env } from '../../config/env.js';
import {
  EVENTO_ALCANCE_REDUZIDO,
  EVENTO_APROVACAO_ABERTA,
  EVENTO_REGRA_MUDOU,
  EVENTO_STATUS_DA_APROVACAO,
} from '../../modules/aprovacoes/eventos/eventos-de-aprovacoes.js';
import { EVENTO_NOTIFICAR } from '../../modules/notificacoes/eventos/eventos-de-notificacoes.js';
import { montarBase } from '../base.js';
import { montarEmails } from '../emails.js';
import { montarDestinosDoOutbox } from '../worker.js';

const base = montarBase(
  Env.carregar({
    DATABASE_URL: 'postgres://x:y@localhost:5432/z',
    LOG_LEVEL: 'silent',
    COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres',
  }),
);

afterAll(async () => {
  await base.banco.encerrar();
});

describe('montarDestinosDoOutbox', () => {
  const fila = { enfileirar: async () => Promise.resolve() };
  const { destinos: dosEmails } = montarEmails(base, fila);
  const destinos = montarDestinosDoOutbox(base, fila, dosEmails);

  it.each([
    'conta.criada',
    'conta.primeira_transferencia',
    'importacao.criada',
    'recorrencia.a_gerar',
    EVENTO_APROVACAO_ABERTA,
    EVENTO_STATUS_DA_APROVACAO,
    EVENTO_REGRA_MUDOU,
    EVENTO_ALCANCE_REDUZIDO,
    EVENTO_NOTIFICAR,
  ])('%s tem destino próprio: não cai no log', (tipo) => {
    expect(destinos.has(tipo)).toBe(true);
  });

  it('os e-mails continuam no mapa', () => {
    expect(dosEmails.size).toBeGreaterThan(0);
    for (const [tipo, destino] of dosEmails) expect(destinos.get(tipo)).toBe(destino);
  });
});
