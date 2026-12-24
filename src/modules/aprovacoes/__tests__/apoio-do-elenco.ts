import type { Express } from 'express';
import { DestinoNoLog } from '../../../infra/outbox/destino-no-log.js';
import { DestinoPorTipo } from '../../../infra/outbox/destino-por-tipo.js';
import { DespachanteDoOutbox } from '../../../infra/outbox/despachante-do-outbox.js';
import { OutboxRepository } from '../../../infra/outbox/outbox.repository.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { montarDestinosDeAprovacao } from '../../../composicao/avisos-de-aprovacao.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { porPapel, porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { banco, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import type { OpcoesDoMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { comNiveis } from './apoio-da-central.js';
import { recebidasPor } from './apoio-de-avisos.js';
import { type EmDecisao, type Mesa, mesaNa, novaPessoa, pendente, type Pessoa } from './apoio-de-decisoes.js';

/**
 * Elenco do parecer da S5.6c: Caio, operador, cria; Ana, Bia e Davi são aprovadores; Eva e Fábio, os
 * administradores. As caixas saem em texto curto: "PEND 1.n2" é o aviso de pendência do nível 2 da primeira
 * solicitação do título.
 */

export const NOMES = ['caio', 'ana', 'bia', 'davi', 'eva', 'fabio'] as const;
export type Nome = (typeof NOMES)[number];

/** Quem aprova (pessoas ou o papel) e quantas aprovações (padrão 1). */
export type NivelDoElenco = readonly [quem: readonly Nome[] | Papel, minimo?: number];

export interface Elenco extends Record<Nome, Pessoa> {
  /** Os títulos lançados por ela são de Caio. */
  readonly m: Mesa;
  readonly empresa: string;
}

export interface OpcoesDoElenco {
  readonly fabio?: OpcoesDoMembro;
  readonly caio?: OpcoesDoMembro;
  /** Um app que já existe, para várias empresas dividirem o pool: cada elenco faz 6 logins dos 30 dele. */
  readonly app?: Express;
}

export async function elenco(niveis: readonly NivelDoElenco[], opcoes: OpcoesDoElenco = {}): Promise<Elenco> {
  const base = await mesaNa(opcoes.app ?? novaApp());
  const caio = await novaPessoa(base, { papel: 'operador', extras: [], ...opcoes.caio });
  const { ana, bia, davi, caio: eva } = base;
  // Suspenso ou convidado não entra: a caixa dele é lida direto do banco.
  const fabio = await novoAdministrador(base, opcoes.fabio);
  const gente = { caio, ana, bia, davi, eva, fabio };
  const doRetrato = niveis.map(([quem, minimo = 1], i) =>
    typeof quem === 'string'
      ? porPapel(i + 1, minimo, quem)
      : porPessoas(
          i + 1,
          minimo,
          quem.map((nome) => gente[nome].usuarioId),
        ),
  );
  const m = await comNiveis(base, ...doRetrato);
  const { empresa } = m.ref;
  return { ...gente, empresa, m: { ...m, ref: { ...m.ref, sessao: caio.sessao } } };
}

async function novoAdministrador(m: Mesa, opcoes: OpcoesDoMembro = {}): Promise<Mesa['ana']> {
  return novaPessoa(m, { papel: 'admin_empresa', extras: [], ...opcoes });
}

export const pendenteDe = async (e: Elenco, valor?: string): Promise<EmDecisao> => pendente(e.m, valor);

const CURTO: Readonly<Record<string, string>> = {
  aprovacao_pendente: 'PEND',
  aprovacao_sem_aprovador: 'SEM',
  aprovacao_reaplicada: 'REAP',
  titulo_aprovado: 'APROV',
  titulo_rejeitado: 'REJ',
  excesso_aprovado: 'EXC-APROV',
  excesso_rejeitado: 'EXC-REJ',
};

/** "<solicitação>:nK" → "<número da solicitação>.nK". */
async function numerosDas(empresa: string): Promise<ReadonlyMap<string, number>> {
  const { rows } = await dono.query<{ id: string; numero: number }>(
    'select id, numero from solicitacoes_aprovacao where organizacao_id = $1',
    [empresa],
  );
  return new Map(rows.map(({ id, numero }) => [id, numero]));
}

/** O que cada pessoa recebeu, na ordem; quem não recebeu nada não aparece. */
export async function caixas(e: Elenco): Promise<Partial<Record<Nome, string[]>>> {
  const numeros = await numerosDas(e.empresa);
  const todas = await recebidasPor(NOMES.map((nome) => e[nome].usuarioId));
  const lidas = NOMES.map((nome) => {
    const dela = todas.filter(({ usuarioId }) => usuarioId === e[nome].usuarioId);
    return [nome, dela.map((linha) => emTexto(linha, numeros))] as const;
  });
  return Object.fromEntries(lidas.filter(([, avisos]) => avisos.length > 0));
}

function emTexto(
  { tipo, dados }: { readonly tipo: string; readonly dados: unknown },
  numeros: ReadonlyMap<string, number>,
): string {
  const { solicitacaoId, nivel } = lidos(dados);
  const onde = nivel === undefined ? '' : `.n${nivel}`;
  return `${CURTO[tipo] ?? tipo} ${String(numeros.get(solicitacaoId ?? ''))}${onde}`;
}

export function lidos(dados: unknown): Readonly<Record<string, string | undefined>> {
  if (typeof dados !== 'object' || dados === null) throw new Error('aviso sem dados');
  return Object.fromEntries(Object.entries(dados).map(([campo, valor]) => [campo, String(valor)]));
}

/** O outbox é um só para todos os testes: dá os pendentes de antes como processados. */
export async function esvaziarOutbox(): Promise<void> {
  await dono.query('update eventos_outbox set processado_em = now() where processado_em is null');
}

/** O despachante do worker, com os destinos do módulo e o log para os outros tipos. */
export function despachante(): {
  readonly despachante: DespachanteDoOutbox;
  readonly rastreador: RastreadorEmMemoria;
} {
  const logger = criarLogger('silent');
  const rastreador = new RastreadorEmMemoria();
  const destino = new DestinoPorTipo(new Map(montarDestinosDeAprovacao({ banco })), new DestinoNoLog(logger));
  const outbox = new OutboxRepository();
  return { despachante: new DespachanteDoOutbox({ banco, outbox, destino, logger, rastreador }), rastreador };
}

export interface Drenagem {
  readonly entregues: number;
  readonly falhas: number;
  /** Duração de cada lote (uma transação de até 15 s cada). */
  readonly lotesMs: readonly number[];
}

/** Publica lote a lote, como a varredura do worker, até a fila acabar. */
export async function drenar(d: DespachanteDoOutbox): Promise<Drenagem> {
  const total = { entregues: 0, falhas: 0 };
  const lotesMs: number[] = [];
  for (;;) {
    const inicio = performance.now();
    const { entregues, falhas } = await d.publicarLote();
    if (entregues + falhas === 0) return { ...total, lotesMs };
    lotesMs.push(Math.round(performance.now() - inicio));
    total.entregues += entregues;
    total.falhas += falhas;
  }
}

export async function vinculoDe(empresa: string, usuarioId: string): Promise<string> {
  const { rows } = await dono.query<{ id: string }>(
    'select id from organizacao_usuarios where organizacao_id = $1 and usuario_id = $2',
    [empresa, usuarioId],
  );
  return rows[0]?.id ?? '';
}
