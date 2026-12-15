import type { Modulo } from '../../../domain/permissoes/modulos.js';
import type { DadosDoPlano } from '../repositories/planos.repository.js';

/** Um plano no painel da plataforma. */
export interface PlanoDto {
  readonly id: string;
  readonly codigo: string;
  readonly nome: string;
  /** String decimal com 2 casas ("199.90"). */
  readonly mensalidade: string;
  readonly ativo: boolean;
  /** Contratáveis incluídos, na ordem do catálogo (os sempre ativos não aparecem). */
  readonly modulos: readonly Modulo[];
  readonly versao: number;
  readonly criadoEm: string;
  readonly atualizadoEm: string;
}

/** Campo a campo, nunca a linha do banco. Só o admin da plataforma vê planos por estas rotas. */
export class PlanoMapper {
  paraDto(dados: DadosDoPlano): PlanoDto {
    return {
      id: dados.id,
      codigo: dados.codigo,
      nome: dados.nome,
      mensalidade: dados.mensalidade.paraDecimal(),
      ativo: dados.ativo,
      modulos: dados.modulos.listar(),
      versao: dados.versao,
      criadoEm: dados.criadoEm.toISOString(),
      atualizadoEm: dados.atualizadoEm.toISOString(),
    };
  }
}
