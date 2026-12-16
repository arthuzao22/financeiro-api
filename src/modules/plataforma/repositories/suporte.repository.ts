import { z } from 'zod';
import { PAPEIS, type Papel } from '../../../domain/permissoes/catalogo.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { PosicaoNaLista } from '../../../shared/http/cursor.js';
import { STATUS_DO_MEMBRO } from '../../equipe/repositories/equipe.repository.js';

/** Uma página de dados de uma empresa, sempre filtrada pelo id dela. */
export interface ConsultaDeSuporte {
  readonly organizacaoId: string;
  /** Lê um a mais para saber se há próxima página. */
  readonly quantos: number;
  readonly apos: PosicaoNaLista | null;
}

/** Um vínculo da empresa como o suporte o vê. */
export interface MembroNoSuporte {
  readonly id: string;
  readonly nome: string;
  readonly email: string;
  readonly papel: Papel;
  readonly status: (typeof STATUS_DO_MEMBRO)[number];
  readonly criadoEm: Date;
}

/** Os metadados de um arquivo (nunca a chave do storage). */
export interface ArquivoNoSuporte {
  readonly id: string;
  readonly categoria: string;
  readonly mime: string;
  readonly tamanhoBytes: bigint;
  readonly enviadoPor: string | null;
  readonly confirmadoEm: Date | null;
  readonly criadoEm: Date;
}

const LinhasDoMembro = z.array(
  z.object({
    id: z.uuid(),
    nome: z.string(),
    email: z.string(),
    papel: z.enum(PAPEIS),
    status: z.enum(STATUS_DO_MEMBRO),
    criado_em: z.date(),
  }),
);

const LinhasDoArquivo = z.array(
  z.object({
    id: z.uuid(),
    categoria: z.string(),
    mime: z.string(),
    tamanho_bytes: z.bigint(),
    enviado_por: z.uuid().nullable(),
    confirmado_em: z.date().nullable(),
    criado_em: z.date(),
  }),
);

const LinhasId = z.array(z.object({ id: z.uuid() }));

/**
 * O cursor guarda milissegundos (`Cursor`); `created_at` tem microssegundos. A ordem e a comparação
 * usam o mesmo corte, para não pular nem repetir linha entre páginas.
 */
function criadoEmMs(alias: string): Prisma.Sql {
  return Prisma.sql`date_trunc('milliseconds', ${Prisma.raw(alias)}.created_at)`;
}

function depoisDe(alias: string, apos: PosicaoNaLista | null): Prisma.Sql {
  if (apos === null) return Prisma.empty;
  const criado = criadoEmMs(alias);
  return Prisma.sql`AND (${criado}, ${Prisma.raw(alias)}.id) < (${apos.criadoEm}::timestamptz, ${apos.id}::uuid)`;
}

/**
 * Leitura de suporte (S2.9, D42), sempre dentro do `banco.comSuporte` (admin, só leitura). O admin
 * passa pela RLS, então **toda** consulta filtra `organizacao_id` explicitamente.
 */
export class SuporteRepository {
  async existe(tx: Tx, organizacaoId: string): Promise<boolean> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT o.id FROM organizacoes o WHERE o.id = ${organizacaoId}::uuid`;
    return LinhasId.parse(linhas).length > 0;
  }

  /** Vínculos da empresa (qualquer status), mais recentes primeiro. */
  async equipe(tx: Tx, consulta: ConsultaDeSuporte): Promise<MembroNoSuporte[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ou.id, u.nome, u.email::text AS email, ou.papel, ou.status, ${criadoEmMs('ou')} AS criado_em
        FROM organizacao_usuarios ou
        JOIN usuarios u ON u.id = ou.usuario_id
       WHERE ou.organizacao_id = ${consulta.organizacaoId}::uuid ${depoisDe('ou', consulta.apos)}
       ORDER BY ${criadoEmMs('ou')} DESC, ou.id DESC
       LIMIT ${consulta.quantos}`;
    return LinhasDoMembro.parse(linhas).map(({ criado_em, ...resto }) => ({ ...resto, criadoEm: criado_em }));
  }

  /** Metadados dos arquivos da empresa, mais recentes primeiro. */
  async arquivos(tx: Tx, consulta: ConsultaDeSuporte): Promise<ArquivoNoSuporte[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT a.id, a.categoria, a.mime, a.tamanho_bytes, a.enviado_por, a.confirmado_em,
             ${criadoEmMs('a')} AS criado_em
        FROM arquivos a
       WHERE a.organizacao_id = ${consulta.organizacaoId}::uuid ${depoisDe('a', consulta.apos)}
       ORDER BY ${criadoEmMs('a')} DESC, a.id DESC
       LIMIT ${consulta.quantos}`;
    return LinhasDoArquivo.parse(linhas).map((linha) => ({
      id: linha.id,
      categoria: linha.categoria,
      mime: linha.mime,
      tamanhoBytes: linha.tamanho_bytes,
      enviadoPor: linha.enviado_por,
      confirmadoEm: linha.confirmado_em,
      criadoEm: linha.criado_em,
    }));
  }
}
