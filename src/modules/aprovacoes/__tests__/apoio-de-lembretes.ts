import { expect } from 'vitest';
import {
  montarLembretesDeAprovacao,
  type LembretesDeAprovacao,
} from '../../../composicao/lembretes-de-aprovacao.js';
import { Env } from '../../../config/env.js';
import type { Email, EnviadorDeEmail } from '../../../infra/email/enviador-de-email.js';
import { falhaDeEnvio } from '../../../infra/email/falha-de-envio.js';
import { EnfileiradorEmMemoria } from '../../../infra/jobs/__tests__/enfileirador-em-memoria.js';
import type { EnfileiradorDeJobs, PedidoDeJob } from '../../../infra/jobs/tarefa-da-fila.js';
import { criarLogger, type Logger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { banco, SEGREDO_COOKIE } from '../../auth/__tests__/cenario-de-auth.js';
import { alterar, suspender } from '../../equipe/__tests__/cenario-de-equipe.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import type { PendentesPorAssunto } from '../repositories/central-de-aprovacoes.repository.js';
import type { Pessoa } from './apoio-de-decisoes.js';
import { type Elenco, vinculoDe } from './apoio-do-elenco.js';

/**
 * Apoio do resumo diário (S5.6e, D66 b): o job e a tarefa da composição real, com o relógio parado às 08h de
 * Brasília e um enviador que guarda. O job passa por todas as empresas do banco de teste: tudo aqui filtra a
 * do teste.
 */

export const OITO_DA_MANHA = new Date('2026-12-23T11:00:00Z');
export const HOJE = '2026-12-23';
export const WEB_ORIGEM = 'https://app.exemplo.test';

const env = Env.carregar({
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
  LOG_LEVEL: 'silent',
  COOKIE_SEGREDO: SEGREDO_COOKIE,
  WEB_ORIGEM,
});

/** Guarda os e-mails; enquanto houver `falha`, recusa com ela, trocada como o enviador SMTP faz. */
export class EnviadorDeTeste implements EnviadorDeEmail {
  readonly enviados: Email[] = [];
  tentativas = 0;
  falha: Error | null = null;

  async enviar(email: Email): Promise<void> {
    this.tentativas += 1;
    if (this.falha !== null) return Promise.reject(falhaDeEnvio(this.falha));
    this.enviados.push(email);
    return Promise.resolve();
  }
}

export interface Bancada extends LembretesDeAprovacao {
  readonly enviador: EnviadorDeTeste;
  readonly rastreador: RastreadorEmMemoria;
  readonly logger: Logger;
  /** As linhas do log, em JSON. */
  readonly log: string[];
  readonly pedidosDa: (empresa: string) => PedidoDeJob[];
  /** Executa a tarefa uma vez; devolve só o que ela enviou. */
  readonly enviar: (dados: unknown) => Promise<Email[]>;
}

export interface OpcoesDaBancada {
  readonly agora?: () => Date;
  /** No lugar da fila em memória; `pedidosDa` fica vazio. */
  readonly fila?: EnfileiradorDeJobs;
}

export function bancada({ agora = () => OITO_DA_MANHA, fila }: OpcoesDaBancada = {}): Bancada {
  const memoria = new EnfileiradorEmMemoria();
  const enviador = new EnviadorDeTeste();
  const rastreador = new RastreadorEmMemoria();
  const log: string[] = [];
  const logger = criarLogger('info', { write: (linha) => void log.push(linha) });
  const base = { env, banco, logger, rastreador };
  const pecas = montarLembretesDeAprovacao(base, fila ?? memoria, { agora, enviador });
  const enviar = async (dados: unknown): Promise<Email[]> => {
    const antes = enviador.enviados.length;
    await pecas.tarefa.executar(dados);
    return enviador.enviados.slice(antes);
  };
  const pedidosDa = (empresa: string): PedidoDeJob[] =>
    memoria.pedidos.filter(({ dados }) => dados.organizacaoId === empresa);
  return { ...pecas, enviador, rastreador, logger, log, pedidosDa, enviar };
}

export const pedidoPara = (organizacaoId: string, { usuarioId }: Pick<Pessoa, 'usuarioId'>): object => ({
  organizacaoId,
  usuarioId,
  data: HOJE,
});

/** Roda o job e devolve de quem são os pedidos da empresa. */
export async function pedidosDoJob(b: Bancada, empresa: string): Promise<(string | undefined)[]> {
  const antes = b.pedidosDa(empresa).length;
  await b.job.executar();
  return b
    .pedidosDa(empresa)
    .slice(antes)
    .map(({ dados }) => dados.usuarioId)
    .sort();
}

const EXCESSO = 'de excesso de multa e juros';
/** "2 títulos", "1 pedido de excesso de multa e juros" ou os dois, com " e ". */
const ESPERAM = new RegExp(
  `: (?:(\\d+) títulos?(?: e (?=\\d)| (?=aguard)))?(?:(\\d+) pedidos? ${EXCESSO} )?aguardam? a sua aprovação`,
);

/** Quantos títulos e quantos pedidos de excesso o e-mail diz; `null` sem e-mail. Assunto e texto dizem o mesmo. */
export function contagemDo(emails: readonly Email[]): PendentesPorAssunto | null {
  const [email, ...outros] = emails;
  if (email === undefined) return null;
  expect(outros).toEqual([]);
  const [doAssunto, doTexto] = [email.assunto, email.texto].map(contagemEm);
  expect(doTexto, email.texto).toEqual(doAssunto);
  return doAssunto ?? null;
}

function contagemEm(texto: string): PendentesPorAssunto {
  const [, titulo = '0', excesso = '0'] = ESPERAM.exec(texto) ?? [];
  const lida = { titulo: Number(titulo), excesso: Number(excesso) };
  expect(lida.titulo + lida.excesso, texto).toBeGreaterThan(0);
  return lida;
}

/** O total do e-mail; `null` sem e-mail. */
export function numeroDo(emails: readonly Email[]): number | null {
  const contagem = contagemDo(emails);
  return contagem === null ? null : contagem.titulo + contagem.excesso;
}

export async function emailDe({ usuarioId }: Pick<Pessoa, 'usuarioId'>): Promise<string> {
  const { email } = await banco.comSistema(async (tx) =>
    tx.usuario.findUniqueOrThrow({ where: { id: usuarioId }, select: { email: true } }),
  );
  return email;
}

/** Eva muda a equipe pela rota: um PATCH com o `corpo`, ou a suspensão. */
export async function mudarEquipe(
  e: Elenco,
  quem: Pick<Pessoa, 'usuarioId'>,
  corpo: object | 'suspender',
): Promise<void> {
  const id = await vinculoDe(e.empresa, quem.usuarioId);
  const { sessao } = e.eva;
  const { app } = e.m;
  const pedido =
    corpo === 'suspender'
      ? suspender(app, id, { sessao, corpo: { versao: 1 } })
      : alterar(app, id, { sessao, corpo: { versao: 1, ...corpo } });
  statusDe(await pedido, 200);
}
