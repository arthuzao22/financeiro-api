import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel, PapelDoGrupo, Permissao } from '../../../domain/permissoes/catalogo.js';
import type { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import type { Perfil } from '../repositories/usuarios.repository.js';
import type {
  CadastroEmAnalise,
  StatusDoCadastro,
  VinculoDeEmpresa,
  VinculoDeGrupo,
} from '../repositories/vinculos.repository.js';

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
  /**
   * Papel + extras − negadas da empresa e, se ela for do grupo do usuário, as do grupo, só as dos
   * módulos ativos (`Ator`).
   */
  readonly permissoes: Permissao[];
  /** Módulos ativos da empresa (sempre ativos + plano da assinatura que a cobre + extras, RN-23). */
  readonly modulos: Modulo[];
}

/** Autocadastro (origem `auto`) do usuário ainda não liberado: pendente ou rejeitado (S2.5). */
export interface CadastroEmAnaliseDto {
  readonly organizacaoId: string;
  readonly nomeFantasia: string;
  readonly status: StatusDoCadastro;
}

export interface MeDto {
  readonly usuario: UsuarioDto;
  readonly organizacaoAtiva: EmpresaAtivaDto | null;
  readonly vinculos: VinculoDeEmpresaDto[];
  readonly grupos: VinculoDeGrupoDto[];
  readonly cadastrosEmAnalise: CadastroEmAnaliseDto[];
}

export interface MeComCsrfDto extends MeDto {
  readonly csrfToken: string;
}

export interface DadosDoMe {
  readonly perfil: Perfil;
  readonly vinculos: readonly VinculoDeEmpresa[];
  readonly grupos: readonly VinculoDeGrupo[];
  /** Autocadastros pendentes ou rejeitados com vínculo do usuário (S2.5). */
  readonly cadastros: readonly CadastroEmAnalise[];
  readonly organizacaoAtivaId: string | null;
  /**
   * Módulos ativos da empresa ativa (S2.2, RN-23). Null só quando não há empresa ativa com vínculo
   * listado (aí `organizacaoAtiva` sai null e não há o que filtrar).
   */
  readonly modulos: ModulosAtivos | null;
}

/** Monta a resposta do login, do /auth/me e da troca de organização. */
export class MeMapper {
  paraDto(dados: DadosDoMe): MeDto {
    return {
      usuario: this.usuario(dados.perfil),
      organizacaoAtiva: this.empresaAtiva(dados),
      vinculos: dados.vinculos.map((vinculo) => this.vinculo(vinculo)),
      grupos: dados.grupos.map(({ grupoId, nome, papel }) => ({ grupoId, nome, papel })),
      cadastrosEmAnalise: dados.cadastros.map(({ organizacaoId, nomeFantasia, status }) => ({
        organizacaoId,
        nomeFantasia,
        status,
      })),
    };
  }

  /** Sem vínculo listado na empresa ativa, ou sem os módulos dela: null (falha fechada). */
  private empresaAtiva(dados: DadosDoMe): EmpresaAtivaDto | null {
    const vinculo = dados.vinculos.find((item) => item.organizacaoId === dados.organizacaoAtivaId);
    if (vinculo === undefined || dados.modulos === null) return null;
    const doGrupo = dados.grupos.find((grupo) => grupo.grupoId === vinculo.grupoId);
    const dadosDoAtor = {
      usuarioId: dados.perfil.id,
      organizacaoId: vinculo.organizacaoId,
      papel: vinculo.papel,
      permissoesExtra: vinculo.permissoesExtra,
      permissoesNegadas: vinculo.permissoesNegadas,
      ...(doGrupo === undefined ? {} : { grupo: doGrupo }),
    };
    const ator = Ator.doVinculo(dadosDoAtor, dados.modulos);
    return { ...this.vinculo(vinculo), permissoes: ator.listarPermissoes(), modulos: ator.listarModulos() };
  }

  private usuario(perfil: Perfil): UsuarioDto {
    return { id: perfil.id, nome: perfil.nome, email: perfil.email, adminPlataforma: perfil.adminPlataforma };
  }

  private vinculo(vinculo: VinculoDeEmpresa): VinculoDeEmpresaDto {
    const { organizacaoId, nome, papel, grupoId } = vinculo;
    return { organizacaoId, nome, papel, grupoId };
  }
}
