import type {
  DadosDoGrupo,
  EmpresaDoGrupo,
  GestorDoGrupo,
  StatusDoGestor,
} from '../repositories/grupos.repository.js';
import type { StatusDaOrganizacao } from '../../../domain/organizacoes/maquina-da-organizacao.js';

/** Um grupo econômico no painel da plataforma. */
export interface GrupoDto {
  readonly id: string;
  readonly nome: string;
  readonly titularOrganizacaoId: string | null;
  readonly status: 'ativo' | 'inativo';
  readonly versao: number;
  readonly criadoEm: string;
  readonly atualizadoEm: string;
}

export interface EmpresaDoGrupoDto {
  readonly id: string;
  readonly razaoSocial: string;
  readonly nomeFantasia: string;
  readonly status: StatusDaOrganizacao;
  readonly titular: boolean;
}

export interface GestorDoGrupoDto {
  readonly usuarioId: string;
  readonly nome: string;
  readonly email: string;
  /** `suspenso` = destituído. */
  readonly status: StatusDoGestor;
  readonly desde: string;
}

/** O grupo com as empresas e os gestores (obter e toda escrita). */
export interface GrupoDetalhadoDto extends GrupoDto {
  readonly empresas: readonly EmpresaDoGrupoDto[];
  readonly gestores: readonly GestorDoGrupoDto[];
}

/** O grupo e o que está nele, como o repositório leu. */
export interface GrupoComMembros {
  readonly grupo: DadosDoGrupo;
  readonly empresas: readonly EmpresaDoGrupo[];
  readonly gestores: readonly GestorDoGrupo[];
}

/** Campo a campo, nunca a linha do banco. */
export class GrupoMapper {
  paraDto(dados: DadosDoGrupo): GrupoDto {
    return {
      id: dados.id,
      nome: dados.nome,
      titularOrganizacaoId: dados.titularOrganizacaoId,
      status: dados.status,
      versao: dados.versao,
      criadoEm: dados.criadoEm.toISOString(),
      atualizadoEm: dados.atualizadoEm.toISOString(),
    };
  }

  paraDetalhado(dados: GrupoComMembros): GrupoDetalhadoDto {
    const { grupo } = dados;
    return {
      ...this.paraDto(grupo),
      empresas: dados.empresas.map((empresa) => ({
        ...empresa,
        titular: empresa.id === grupo.titularOrganizacaoId,
      })),
      gestores: dados.gestores.map((gestor) => ({ ...gestor, desde: gestor.desde.toISOString() })),
    };
  }
}
