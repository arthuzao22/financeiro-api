import type { Ator } from '../../../domain/permissoes/ator.js';
import { Documento } from '../../../domain/valores/documento.js';
import type { DadosDaOrganizacao } from '../repositories/organizacoes.repository.js';

const TAMANHO_DO_CPF = 11;
/** CPF gravado fora do formato (não deveria existir): nada aparece. */
const CPF_TODO_MASCARADO = '***.***.***-**';

type ApresentacaoDoDocumento = (documento: string) => string;

const EM_CLARO: ApresentacaoDoDocumento = (documento) => documento;

/** D31: o CPF da empresa PF sai mascarado (`Documento.toString()`); o CNPJ sempre em claro. */
const CPF_MASCARADO: ApresentacaoDoDocumento = (documento) => {
  if (documento.length !== TAMANHO_DO_CPF) return documento;
  return Documento.ehValido(documento) ? Documento.criar(documento).toString() : CPF_TODO_MASCARADO;
};

/**
 * A empresa ativa no painel. DTO por papel (D31), com o mesmo formato: quem tem
 * `organizacao.gerenciar` vê o `documento` em claro; os demais veem o CPF mascarado.
 */
export interface OrganizacaoDto {
  readonly id: string;
  readonly razaoSocial: string;
  readonly nomeFantasia: string;
  /** CNPJ normalizado em claro; CPF em claro só para `organizacao.gerenciar` (D31). */
  readonly documento: string;
  readonly email: string | null;
  readonly telefone: string | null;
  readonly cep: string | null;
  readonly logradouro: string | null;
  readonly numero: string | null;
  readonly complemento: string | null;
  readonly bairro: string | null;
  readonly cidade: string | null;
  readonly uf: string | null;
  readonly fuso: string;
  readonly status: string;
  readonly grupoId: string | null;
  readonly versao: number;
}

/** Campo a campo, nunca a linha do banco (origem do cadastro e aprovação ficam de fora). */
export class OrganizacaoMapper {
  paraDto(dados: DadosDaOrganizacao, ator: Ator): OrganizacaoDto {
    const apresentar = ator.pode('organizacao.gerenciar') ? EM_CLARO : CPF_MASCARADO;
    return {
      id: dados.id,
      razaoSocial: dados.razaoSocial,
      nomeFantasia: dados.nomeFantasia,
      documento: apresentar(dados.documento),
      email: dados.email,
      telefone: dados.telefone,
      cep: dados.cep,
      logradouro: dados.logradouro,
      numero: dados.numero,
      complemento: dados.complemento,
      bairro: dados.bairro,
      cidade: dados.cidade,
      uf: dados.uf,
      fuso: dados.fuso,
      status: dados.status,
      grupoId: dados.grupoId,
      versao: dados.versao,
    };
  }
}
