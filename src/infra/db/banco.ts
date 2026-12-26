import { PrismaPg } from '@prisma/adapter-pg';
import type { AdminNoBanco, AtorNoBanco, ContextoBanco } from './contexto-banco.js';
import { PrismaClient, type Prisma } from './generated/client.js';

export type Tx = Prisma.TransactionClient;
export type { AdminNoBanco, AtorNoBanco, ContextoBanco };

/** Limites da transação (padrão do Prisma: 2 s para pegar conexão, 5 s de duração). */
export interface OpcoesDeTransacao {
  /** Duração máxima; passado disso, o Prisma desfaz a transação. */
  readonly timeoutMs?: number;
  /**
   * Todas as leituras veem o banco como estava no começo (REPEATABLE READ). Só para transação que apenas lê e
   * não trava: quem espera uma trava precisa reler o que mudou, e aqui receberia 40001. Ausente = READ
   * COMMITTED.
   */
  readonly retratoUnico?: boolean;
}

/** Os nomes do Prisma; opção ausente = o padrão dele. */
interface LimitesDoPrisma {
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
}

function limitesDe({ timeoutMs, retratoUnico }: OpcoesDeTransacao): LimitesDoPrisma {
  return {
    ...(timeoutMs !== undefined && { timeout: timeoutMs }),
    ...(retratoUnico === true && { isolationLevel: 'RepeatableRead' }),
  };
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
  async comTenant<T>(
    ator: AtorNoBanco,
    operacao: (tx: Tx) => Promise<T>,
    opcoes: OpcoesDeTransacao = {},
  ): Promise<T> {
    const contexto = { organizacaoId: ator.organizacaoId, usuarioId: ator.usuarioId, sistema: false };
    return this.comContexto(contexto, operacao, opcoes);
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

  /**
   * Suporte da plataforma (acesso excepcional do admin aos dados de uma empresa, S2.9). Uma única
   * transação, em quatro passos:
   * 1. contexto `{ admin: true, somenteLeitura: true }` em nome do usuário do admin;
   * 2. `auditar(tx)` grava a auditoria `acesso_excepcional` (a política `gravar` de
   *    `auditoria_logs` não exige `NOT app_somente_leitura()`, então o admin grava);
   * 3. `SET TRANSACTION READ ONLY`: daqui em diante o Postgres recusa qualquer escrita (25006),
   *    inclusive nas tabelas cujas políticas aceitam `app_admin()` sem olhar o `somenteLeitura`
   *    (`usuarios`, `sessoes`, `planos`, `assinaturas_plataforma`...);
   * 4. `ler(tx)` consulta e devolve o resultado.
   *
   * Atomicidade: é uma transação só. Se `ler` lançar, tudo é desfeito, **inclusive a auditoria**:
   * leitura que falhou não entregou dado, e não fica registro de um acesso que não aconteceu. Se
   * `auditar` lançar, `ler` nem roda (sem auditoria, sem acesso).
   */
  async comSuporte<T>(
    admin: AdminNoBanco,
    auditar: (tx: Tx) => Promise<void>,
    ler: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    const contexto = {
      organizacaoId: null,
      usuarioId: admin.usuarioId,
      sistema: false,
      admin: true,
      somenteLeitura: true,
    };
    return this.comContexto(contexto, async (tx) => {
      await auditar(tx);
      await this.travarEscrita(tx);
      return ler(tx);
    });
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
    return this.prisma.$transaction(async (tx) => {
      await this.definirContexto(tx, contexto);
      return operacao(tx);
    }, limitesDe(opcoes));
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

  /**
   * Torna o resto da transação somente leitura. O Postgres aceita passar para READ ONLY mesmo
   * depois de escritas na mesma transação (o contrário, voltar a READ WRITE, ele recusa).
   */
  protected async travarEscrita(tx: Tx): Promise<void> {
    await tx.$executeRaw`set transaction read only`;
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
