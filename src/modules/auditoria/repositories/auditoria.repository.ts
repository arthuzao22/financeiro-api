import type { Tx } from '../../../infra/db/banco.js';
import type { Prisma } from '../../../infra/db/generated/client.js';

/** Um registro de `auditoria_logs` como a leitura devolve (sem o `user_agent`). */
export interface RegistroGravado {
  readonly id: bigint;
  readonly organizacaoId: string | null;
  readonly usuarioId: string | null;
  readonly acao: string;
  readonly entidadeTipo: string;
  readonly entidadeId: string | null;
  readonly antes: Prisma.JsonValue;
  readonly depois: Prisma.JsonValue;
  readonly acessoExcepcional: boolean;
  readonly ip: string | null;
  readonly requestId: string | null;
  readonly criadoEm: Date;
}

/** Filtros exatos da trilha; ausente = sem filtro. */
export interface FiltrosDaAuditoria {
  readonly organizacaoId?: string | undefined;
  readonly usuarioId?: string | undefined;
  readonly acao?: string | undefined;
  readonly entidadeTipo?: string | undefined;
  readonly entidadeId?: string | undefined;
  readonly acessoExcepcional?: boolean | undefined;
  readonly de?: Date | undefined;
  readonly ate?: Date | undefined;
}

export interface ConsultaDaAuditoria {
  readonly filtros: FiltrosDaAuditoria;
  /** Só registros com id menor que este (página seguinte); null: do mais recente. */
  readonly antesDe: bigint | null;
  /** Lê um a mais para saber se há próxima página. */
  readonly quantos: number;
}

export interface UsuarioDoRegistro {
  readonly id: string;
  readonly nome: string;
  readonly email: string;
}

export interface OrganizacaoDoRegistro {
  readonly id: string;
  readonly nome: string;
}

/** Quem aparece numa página da trilha, por id (uma consulta por tabela, não por registro). */
export interface EnvolvidosNaAuditoria {
  readonly usuarios: ReadonlyMap<string, UsuarioDoRegistro>;
  readonly organizacoes: ReadonlyMap<string, OrganizacaoDoRegistro>;
}

const COLUNAS = {
  id: true,
  organizacaoId: true,
  usuarioId: true,
  acao: true,
  entidadeTipo: true,
  entidadeId: true,
  antes: true,
  depois: true,
  acessoExcepcional: true,
  ip: true,
  requestId: true,
  createdAt: true,
} as const;

const idsDe = (valores: readonly (string | null)[]): string[] => [
  ...new Set(valores.flatMap((valor) => (valor === null ? [] : [valor]))),
];

function periodo(de: Date | undefined, ate: Date | undefined): Prisma.AuditoriaLogWhereInput {
  if (de === undefined && ate === undefined) return {};
  return {
    createdAt: { ...(de === undefined ? {} : { gte: de }), ...(ate === undefined ? {} : { lte: ate }) },
  };
}

/** Quem e onde: empresa, usuário e acesso excepcional (ausente = sem filtro). */
function deQuem(filtros: FiltrosDaAuditoria): Prisma.AuditoriaLogWhereInput {
  const { organizacaoId, usuarioId, acessoExcepcional } = filtros;
  return {
    ...(organizacaoId === undefined ? {} : { organizacaoId }),
    ...(usuarioId === undefined ? {} : { usuarioId }),
    ...(acessoExcepcional === undefined ? {} : { acessoExcepcional }),
  };
}

/** O quê: ação exata e entidade (ausente = sem filtro). */
function doQue(filtros: FiltrosDaAuditoria): Prisma.AuditoriaLogWhereInput {
  const { acao, entidadeTipo, entidadeId } = filtros;
  return {
    ...(acao === undefined ? {} : { acao }),
    ...(entidadeTipo === undefined ? {} : { entidadeTipo }),
    ...(entidadeId === undefined ? {} : { entidadeId }),
  };
}

function onde(consulta: ConsultaDaAuditoria): Prisma.AuditoriaLogWhereInput {
  const { filtros, antesDe } = consulta;
  return {
    ...deQuem(filtros),
    ...doQue(filtros),
    ...periodo(filtros.de, filtros.ate),
    ...(antesDe === null ? {} : { id: { lt: antesDe } }),
  };
}

/**
 * Leitura de `auditoria_logs`, do mais recente para o mais antigo (`id desc`, a PK). Os filtros
 * de empresa e de entidade usam `auditoria_logs_org_ix` e `auditoria_logs_entidade_ix`. O RLS só
 * deixa ler a empresa do contexto, o admin da plataforma e o sistema.
 */
export class AuditoriaRepository {
  async listar(tx: Tx, consulta: ConsultaDaAuditoria): Promise<RegistroGravado[]> {
    const linhas = await tx.auditoriaLog.findMany({
      where: onde(consulta),
      orderBy: { id: 'desc' },
      take: consulta.quantos,
      select: COLUNAS,
    });
    return linhas.map(({ createdAt, ...resto }) => ({ ...resto, criadoEm: createdAt }));
  }

  /** Nome e e-mail de quem fez e nome fantasia da empresa, dos registros da página. */
  async envolvidos(tx: Tx, registros: readonly RegistroGravado[]): Promise<EnvolvidosNaAuditoria> {
    const usuarios = await tx.usuario.findMany({
      where: { id: { in: idsDe(registros.map((r) => r.usuarioId)) } },
      select: { id: true, nome: true, email: true },
    });
    const organizacoes = await tx.organizacao.findMany({
      where: { id: { in: idsDe(registros.map((r) => r.organizacaoId)) } },
      select: { id: true, nomeFantasia: true },
    });
    return {
      usuarios: new Map(usuarios.map((u) => [u.id, u])),
      organizacoes: new Map(organizacoes.map(({ id, nomeFantasia }) => [id, { id, nome: nomeFantasia }])),
    };
  }
}
