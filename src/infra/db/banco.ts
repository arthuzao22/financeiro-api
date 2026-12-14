import { PrismaPg } from '@prisma/adapter-pg';
import type { AdminNoBanco, AtorNoBanco, ContextoBanco } from './contexto-banco.js';
import { PrismaClient, type Prisma } from './generated/client.js';

export type Tx = Prisma.TransactionClient;
export type { AdminNoBanco, AtorNoBanco, ContextoBanco };

/** Limites da transação (padrão do Prisma: 2 s para pegar conexão, 5 s de duração). */
export interface OpcoesDeTransacao {
  /** Duração máxima; passado disso, o Prisma desfaz a transação. */
  readonly timeoutMs?: number;
}

const LIGADO = 'on';
const DESLIGADO = '';

/**
 * Acesso ao Postgres via Prisma. Toda operação passa por um contexto (`comTenant` e afins), que
 * define as variáveis do RLS com `set_config` local: morrem no fim da transação. Sem contexto,
 * as funções `app_*()` devolvem nulo e o RLS falha fechado (0 linhas).
 */
export class Banco {
  private readonly prisma: PrismaClient;

  constructor(urlConexao: string) {
    // Mensagem mínima: sem o trecho do código nem os argumentos da consulta no `message`.
    this.prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: urlConexao }),
      errorFormat: 'minimal',
    });
  }

  /** Tudo que é de uma empresa (o padrão dos services). */
  async comTenant<T>(ator: AtorNoBanco, operacao: (tx: Tx) => Promise<T>): Promise<T> {
    const contexto = { organizacaoId: ator.organizacaoId, usuarioId: ator.usuarioId, sistema: false };
    return this.comContexto(contexto, operacao);
  }

  /**
   * Sem empresa ativa: tabelas de identidade (usuários, sessões, tokens) e, com usuário, os
   * vínculos e organizações dele. Usado pela autenticação e pela troca de organização.
   */
  async comUsuario<T>(usuarioId: string | null, operacao: (tx: Tx) => Promise<T>): Promise<T> {
    return this.comContexto({ organizacaoId: null, usuarioId, sistema: false }, operacao);
  }

  /** Rotas /plataforma: o admin da plataforma enxerga todas as organizações (com auditoria). */
  async comAdmin<T>(admin: AdminNoBanco, operacao: (tx: Tx) => Promise<T>): Promise<T> {
    const contexto = { organizacaoId: null, usuarioId: admin.usuarioId, sistema: false, admin: true };
    return this.comContexto(contexto, operacao);
  }

  /** Só no worker (outbox, jobs e provedores) e nos scripts locais (seed). Nunca numa requisição. */
  async comSistema<T>(operacao: (tx: Tx) => Promise<T>, opcoes: OpcoesDeTransacao = {}): Promise<T> {
    return this.comContexto({ organizacaoId: null, usuarioId: null, sistema: true }, operacao, opcoes);
  }

  async comContexto<T>(
    contexto: ContextoBanco,
    operacao: (tx: Tx) => Promise<T>,
    opcoes: OpcoesDeTransacao = {},
  ): Promise<T> {
    const limites = opcoes.timeoutMs === undefined ? {} : { timeout: opcoes.timeoutMs };
    return this.prisma.$transaction(async (tx) => {
      await this.definirContexto(tx, contexto);
      return operacao(tx);
    }, limites);
  }

  /** Banco fora ou lento responde `false`: quem decide o status HTTP é o health check. */
  async verificarConexao(): Promise<boolean> {
    try {
      const linhas = await this.prisma.$queryRaw<unknown[]>`select 1 as ok`;
      return linhas.length === 1;
    } catch {
      return false;
    }
  }

  async encerrar(): Promise<void> {
    await this.prisma.$disconnect();
  }

  private async definirContexto(tx: Tx, contexto: ContextoBanco): Promise<void> {
    const ligado = (valor: boolean | undefined): string => (valor === true ? LIGADO : DESLIGADO);
    await tx.$queryRaw`select
      set_config('app.org_id', ${contexto.organizacaoId ?? DESLIGADO}, true),
      set_config('app.usuario_id', ${contexto.usuarioId ?? DESLIGADO}, true),
      set_config('app.sistema', ${ligado(contexto.sistema)}, true),
      set_config('app.admin', ${ligado(contexto.admin)}, true),
      set_config('app.grupo_id', ${contexto.grupoId ?? DESLIGADO}, true),
      set_config('app.org_contraparte', ${contexto.contraparteId ?? DESLIGADO}, true),
      set_config('app.somente_leitura', ${ligado(contexto.somenteLeitura)}, true)`;
  }
}
