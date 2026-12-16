import type { DadosBancarios } from '../../../domain/pessoas/dados-bancarios.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { CamposDaPessoa, DadosDaPessoa } from '../repositories/pessoas.repository.js';

/** Ações que o painel mostra para a pessoa. */
export const ACOES_DA_PESSOA = ['alterar', 'desativar', 'ativar'] as const;
export type AcaoDaPessoa = (typeof ACOES_DA_PESSOA)[number];

/** Permissão das escritas e dos dados bancários (`docs/02` §6.1). */
export const PERMISSAO_DE_GERENCIAR = 'cadastros.gerenciar';

/** Uma pessoa no painel (listagem e respostas de escrita): nunca os dados bancários. */
export interface PessoaDto extends CamposDaPessoa {
  readonly id: string;
  readonly ativo: boolean;
  /** Se há conta ou chave Pix gravada (os dados só no `GET /pessoas/:id`, com `cadastros.gerenciar`). */
  readonly temDadosBancarios: boolean;
  readonly versao: number;
  readonly criadoEm: string;
  /** Vazia sem `cadastros.gerenciar`. */
  readonly acoesPermitidas: readonly AcaoDaPessoa[];
}

/** `GET /pessoas/:id`: a pessoa e os dados bancários (null sem eles ou sem `cadastros.gerenciar`). */
export interface PessoaDetalhadaDto extends PessoaDto {
  readonly dadosBancarios: DadosBancarios | null;
}

function acoesDe(dados: DadosDaPessoa, ator: Ator): readonly AcaoDaPessoa[] {
  if (!ator.pode(PERMISSAO_DE_GERENCIAR)) return [];
  return dados.ativo ? ['alterar', 'desativar'] : ['alterar', 'ativar'];
}

/**
 * Campo a campo, nunca a linha do banco. Não decifra nada: o service entrega os dados bancários
 * já abertos (e só a quem tem `cadastros.gerenciar`).
 */
export class PessoaMapper {
  paraDto(dados: DadosDaPessoa, ator: Ator): PessoaDto {
    return {
      id: dados.id,
      ...dados.campos,
      ativo: dados.ativo,
      temDadosBancarios: dados.dadosBancariosCifrados !== null,
      versao: dados.versao,
      criadoEm: dados.criadoEm.toISOString(),
      acoesPermitidas: acoesDe(dados, ator),
    };
  }

  paraDetalhado(dados: DadosDaPessoa, ator: Ator, dadosBancarios: DadosBancarios | null): PessoaDetalhadaDto {
    return { ...this.paraDto(dados, ator), dadosBancarios };
  }
}
