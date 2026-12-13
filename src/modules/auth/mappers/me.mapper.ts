import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel, PapelDoGrupo, Permissao } from '../../../domain/permissoes/catalogo.js';
import type { Perfil } from '../repositories/usuarios.repository.js';
import type { VinculoDeEmpresa, VinculoDeGrupo } from '../repositories/vinculos.repository.js';

/** O próprio usuário no painel: campo a campo, nunca a linha do banco (sem `senha_hash`). */
export interface UsuarioDto {
  readonly id: string;
  readonly nome: string;
  readonly email: string;
  readonly adminPlataforma: boolean;
}

export interface VinculoDeEmpresaDto {
  readonly organizacaoId: string;
  readonly nome: string;
  readonly papel: Papel;
  readonly grupoId: string | null;
}

export interface VinculoDeGrupoDto {
  readonly grupoId: string;
  readonly nome: string;
  readonly papel: PapelDoGrupo;
}

export interface EmpresaAtivaDto extends VinculoDeEmpresaDto {
  /** Papel + extras − negadas da empresa e, se ela for do grupo do usuário, as do grupo (`Ator`). */
  readonly permissoes: Permissao[];
  /** Módulos do plano da empresa: vazio até o catálogo de módulos e planos (S2.2). */
  readonly modulos: string[];
}

export interface MeDto {
  readonly usuario: UsuarioDto;
  readonly organizacaoAtiva: EmpresaAtivaDto | null;
  readonly vinculos: VinculoDeEmpresaDto[];
  readonly grupos: VinculoDeGrupoDto[];
}

export interface MeComCsrfDto extends MeDto {
  readonly csrfToken: string;
}

export interface DadosDoMe {
  readonly perfil: Perfil;
  readonly vinculos: readonly VinculoDeEmpresa[];
  readonly grupos: readonly VinculoDeGrupo[];
  readonly organizacaoAtivaId: string | null;
}

/** Monta a resposta do login, do /auth/me e da troca de organização. */
export class MeMapper {
  paraDto(dados: DadosDoMe): MeDto {
    const ativo = dados.vinculos.find((vinculo) => vinculo.organizacaoId === dados.organizacaoAtivaId);
    return {
      usuario: this.usuario(dados.perfil),
      organizacaoAtiva: ativo === undefined ? null : this.empresaAtiva(dados, ativo),
      vinculos: dados.vinculos.map((vinculo) => this.vinculo(vinculo)),
      grupos: dados.grupos.map(({ grupoId, nome, papel }) => ({ grupoId, nome, papel })),
    };
  }

  private empresaAtiva(dados: DadosDoMe, vinculo: VinculoDeEmpresa): EmpresaAtivaDto {
    const doGrupo = dados.grupos.find((grupo) => grupo.grupoId === vinculo.grupoId);
    const ator = Ator.doVinculo({
      usuarioId: dados.perfil.id,
      organizacaoId: vinculo.organizacaoId,
      papel: vinculo.papel,
      permissoesExtra: vinculo.permissoesExtra,
      permissoesNegadas: vinculo.permissoesNegadas,
      ...(doGrupo === undefined ? {} : { grupo: doGrupo }),
    });
    return { ...this.vinculo(vinculo), permissoes: ator.listarPermissoes(), modulos: [] };
  }

  private usuario(perfil: Perfil): UsuarioDto {
    return { id: perfil.id, nome: perfil.nome, email: perfil.email, adminPlataforma: perfil.adminPlataforma };
  }

  private vinculo(vinculo: VinculoDeEmpresa): VinculoDeEmpresaDto {
    const { organizacaoId, nome, papel, grupoId } = vinculo;
    return { organizacaoId, nome, papel, grupoId };
  }
}
