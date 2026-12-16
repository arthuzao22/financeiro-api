import type { Prisma } from '../../../infra/db/generated/client.js';
import type {
  EnvolvidosNaAuditoria,
  OrganizacaoDoRegistro,
  RegistroGravado,
  UsuarioDoRegistro,
} from '../repositories/auditoria.repository.js';

/** Um registro da trilha de auditoria (sem `userAgent`). */
export interface RegistroDeAuditoriaDto {
  /** O id bigint em texto. */
  readonly id: string;
  /** Null: ação sem empresa (login, plataforma) ou empresa não encontrada. */
  readonly organizacao: OrganizacaoDoRegistro | null;
  /** Null: ação do sistema ou usuário não encontrado. */
  readonly usuario: UsuarioDoRegistro | null;
  readonly acao: string;
  readonly entidadeTipo: string;
  readonly entidadeId: string | null;
  /** Como foi gravado (os campos sensíveis já saem mascarados na gravação). */
  readonly antes: Prisma.JsonValue;
  readonly depois: Prisma.JsonValue;
  readonly acessoExcepcional: boolean;
  readonly ip: string | null;
  readonly requestId: string | null;
  readonly criadoEm: string;
}

function doMapa<T>(mapa: ReadonlyMap<string, T>, id: string | null): T | null {
  return (id === null ? undefined : mapa.get(id)) ?? null;
}

/** Registro → DTO, campo a campo, com o nome de quem fez e da empresa (busca em lote). */
export class RegistroDeAuditoriaMapper {
  paraDto(registro: RegistroGravado, envolvidos: EnvolvidosNaAuditoria): RegistroDeAuditoriaDto {
    return {
      id: registro.id.toString(),
      organizacao: doMapa(envolvidos.organizacoes, registro.organizacaoId),
      usuario: doMapa(envolvidos.usuarios, registro.usuarioId),
      acao: registro.acao,
      entidadeTipo: registro.entidadeTipo,
      entidadeId: registro.entidadeId,
      antes: registro.antes,
      depois: registro.depois,
      acessoExcepcional: registro.acessoExcepcional,
      ip: registro.ip,
      requestId: registro.requestId,
      criadoEm: registro.criadoEm.toISOString(),
    };
  }
}
