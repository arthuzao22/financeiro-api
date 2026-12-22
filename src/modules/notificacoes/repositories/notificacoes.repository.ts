import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { PosicaoNaLista } from '../../../shared/http/cursor.js';

/** Uma linha nova de `notificacoes` (só o sistema grava, pelo worker). */
export interface NovaNotificacao {
  readonly id: string;
  /** Null: notificação sem empresa (ex.: aviso à plataforma). */
  readonly organizacaoId: string | null;
  readonly usuarioId: string;
  readonly tipo: string;
  readonly titulo: string;
  readonly corpo: string | null;
  /** Só ids e textos curtos: nada de documento nem dado sensível. */
  readonly dados: Readonly<Record<string, string>>;
}

/**
 * Identifica um aviso já gravado: o tipo, a empresa (ou sem empresa) e o valor de `dados.deduplicacao`.
 * A trava e a busca usam os mesmos três.
 */
export interface ChaveDeNotificacao {
  readonly organizacaoId: string | null;
  readonly tipo: string;
  readonly valor: string;
}

/**
 * De quem são as notificações visíveis: as do usuário sem empresa e as da empresa ativa (null:
 * sessão sem empresa ativa, só as sem empresa). É o mesmo recorte da política `ler` do RLS.
 */
export interface EscopoDoUsuario {
  readonly usuarioId: string;
  readonly organizacaoId: string | null;
}

export interface ConsultaDeNotificacoes extends EscopoDoUsuario {
  readonly somenteNaoLidas: boolean;
  /** Lê um a mais para saber se há próxima página. */
  readonly quantos: number;
  readonly apos: PosicaoNaLista | null;
}

export interface MarcacaoDeTodas extends EscopoDoUsuario {
  /** Só as criadas até este instante (null: todas as não lidas). */
  readonly ate: Date | null;
}

/** Uma notificação como o repository a lê. */
export interface NotificacaoGravada {
  readonly id: string;
  readonly organizacaoId: string | null;
  readonly tipo: string;
  readonly titulo: string;
  readonly corpo: string | null;
  readonly dados: Readonly<Record<string, string>>;
  readonly lidaEm: Date | null;
  readonly criadaEm: Date;
}

const LinhaDaNotificacao = z.object({
  id: z.uuid(),
  organizacao_id: z.uuid().nullable(),
  tipo: z.string(),
  titulo: z.string(),
  corpo: z.string().nullable(),
  dados: z.record(z.string(), z.string()),
  lida_em: z.date().nullable(),
  criada_em: z.date(),
});

const LinhasDaNotificacao = z.array(LinhaDaNotificacao);
const LinhasDaExistencia = z.array(z.object({ existe: z.boolean() }));
const LinhasContagem = z.array(z.object({ total: z.number().int() }));
const LinhasUsuario = z.array(z.object({ usuario_id: z.uuid() }));

/**
 * O cursor guarda milissegundos (`Cursor`); `created_at` tem microssegundos. A ordem e a
 * comparação usam o mesmo corte, para não pular nem repetir linha entre páginas.
 */
const CRIADA_EM_MS = Prisma.sql`date_trunc('milliseconds', created_at)`;

const SELECT_NOTIFICACAO = Prisma.sql`
  SELECT id, organizacao_id, tipo, titulo, corpo, dados, lida_em, ${CRIADA_EM_MS} AS criada_em
    FROM notificacoes`;

/**
 * O recorte do usuário, repetido em toda consulta além do RLS (o admin da plataforma e o sistema
 * passam pela política; aqui nunca). Com `organizacaoId` null, `organizacao_id = NULL` é nulo e
 * só as sem empresa entram.
 */
function doUsuario(escopo: EscopoDoUsuario): Prisma.Sql {
  return Prisma.sql`usuario_id = ${escopo.usuarioId}::uuid
    AND (organizacao_id IS NULL OR organizacao_id = ${escopo.organizacaoId}::uuid)`;
}

function depoisDe(apos: PosicaoNaLista | null): Prisma.Sql {
  if (apos === null) return Prisma.empty;
  return Prisma.sql`AND (${CRIADA_EM_MS}, id) < (${apos.criadoEm}::timestamptz, ${apos.id}::uuid)`;
}

function deLinha(linha: z.infer<typeof LinhaDaNotificacao>): NotificacaoGravada {
  return {
    id: linha.id,
    organizacaoId: linha.organizacao_id,
    tipo: linha.tipo,
    titulo: linha.titulo,
    corpo: linha.corpo,
    dados: linha.dados,
    lidaEm: linha.lida_em,
    criadaEm: linha.criada_em,
  };
}

/**
 * `notificacoes`. A gravação é só do sistema (worker, via outbox): a política de INSERT aceita
 * apenas `app_sistema()`; `createMany` sem RETURNING, como no outbox e na auditoria. O usuário lê
 * e marca como lida (GRANT de UPDATE só em `lida_em`); `lida_em = now()` no próprio SQL, nunca o
 * relógio da aplicação (o trigger `notificacoes_proteger` só aceita nulo → instante passado).
 */
export class NotificacoesRepository {
  async criar(tx: Tx, notificacoes: readonly NovaNotificacao[]): Promise<number> {
    if (notificacoes.length === 0) return 0;
    const { count } = await tx.notificacao.createMany({
      data: notificacoes.map((notificacao) => ({ ...notificacao, dados: { ...notificacao.dados } })),
    });
    return count;
  }

  /**
   * Serializa, até o fim da transação, quem grava a mesma notificação (`pg_advisory_xact_lock`):
   * dois jobs do mesmo evento não passam juntos pelo `existe` + `criar`. A chave de 64 bits é o
   * `hashtextextended` de `empresa|tipo|valor` (colisão só faz esperar, nunca grava errado).
   */
  async travar(tx: Tx, chave: ChaveDeNotificacao): Promise<void> {
    const empresa = chave.organizacaoId ?? '-';
    const texto = `notificacao|${empresa}|${chave.tipo}|${chave.valor}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${texto}, 0))`;
  }

  /**
   * Já existe o aviso (`comSistema`), pela coluna gerada `deduplicacao`. Um ramo para cada caso da
   * empresa: juntos num OR, ou com `IS NOT DISTINCT FROM`, o índice não seria usado.
   */
  async existe(tx: Tx, { organizacaoId, tipo, valor }: ChaveDeNotificacao): Promise<boolean> {
    const daEmpresa =
      organizacaoId === null
        ? Prisma.sql`organizacao_id IS NULL`
        : Prisma.sql`organizacao_id = ${organizacaoId}::uuid`;
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT EXISTS (SELECT 1 FROM notificacoes
                      WHERE ${daEmpresa} AND tipo = ${tipo} AND deduplicacao = ${valor}) AS existe`;
    return LinhasDaExistencia.parse(linhas).some((linha) => linha.existe);
  }

  /** Dos usuários dados, os que têm vínculo `ativo` com a empresa (leitura do worker, `comSistema`). */
  async membrosAtivos(tx: Tx, organizacaoId: string, usuarioIds: readonly string[]): Promise<string[]> {
    if (usuarioIds.length === 0) return [];
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT usuario_id FROM organizacao_usuarios
       WHERE organizacao_id = ${organizacaoId}::uuid AND status = 'ativo'
         AND usuario_id = ANY(${[...usuarioIds]}::uuid[])`;
    return LinhasUsuario.parse(linhas).map((linha) => linha.usuario_id);
  }

  /** Mais recentes primeiro, desempate por id. */
  async listar(tx: Tx, consulta: ConsultaDeNotificacoes): Promise<NotificacaoGravada[]> {
    const naoLidas = consulta.somenteNaoLidas ? Prisma.sql`AND lida_em IS NULL` : Prisma.empty;
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_NOTIFICACAO}
      WHERE ${doUsuario(consulta)} ${naoLidas} ${depoisDe(consulta.apos)}
      ORDER BY ${CRIADA_EM_MS} DESC, id DESC
      LIMIT ${consulta.quantos}`;
    return LinhasDaNotificacao.parse(linhas).map(deLinha);
  }

  async contarNaoLidas(tx: Tx, escopo: EscopoDoUsuario): Promise<number> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT count(*)::int AS total FROM notificacoes WHERE ${doUsuario(escopo)} AND lida_em IS NULL`;
    const [linha] = LinhasContagem.parse(linhas);
    return linha?.total ?? 0;
  }

  /** null se não existe ou não é do usuário (na empresa ativa ou sem empresa). */
  async obter(tx: Tx, escopo: EscopoDoUsuario, id: string): Promise<NotificacaoGravada | null> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_NOTIFICACAO}
      WHERE id = ${id}::uuid AND ${doUsuario(escopo)}`;
    const [linha] = LinhasDaNotificacao.parse(linhas);
    return linha === undefined ? null : deLinha(linha);
  }

  /** Marca uma; já lida (ou de outro usuário) não muda nada. */
  async marcarLida(tx: Tx, escopo: EscopoDoUsuario, id: string): Promise<void> {
    await tx.$executeRaw`UPDATE notificacoes SET lida_em = now()
      WHERE id = ${id}::uuid AND ${doUsuario(escopo)} AND lida_em IS NULL`;
  }

  /** Marca as não lidas do recorte (até `ate`, se houver); devolve quantas marcou. */
  async marcarTodas(tx: Tx, marcacao: MarcacaoDeTodas): Promise<number> {
    const ate =
      marcacao.ate === null ? Prisma.empty : Prisma.sql`AND ${CRIADA_EM_MS} <= ${marcacao.ate}::timestamptz`;
    return tx.$executeRaw`UPDATE notificacoes SET lida_em = now()
      WHERE ${doUsuario(marcacao)} AND lida_em IS NULL ${ate}`;
  }
}
