import {
  adminComoAtor,
  maquinaDaOrganizacao,
  type AcaoDaOrganizacao,
  type StatusDaOrganizacao,
} from '../../../domain/organizacoes/maquina-da-organizacao.js';
import type { AdminDaPlataforma } from '../../../shared/http/leitor-de-admin.js';
import type { CampoEditavel } from '../../organizacoes/validators/atualizar-organizacao.validator.js';
import type { DadosDaOrganizacaoNaPlataforma } from '../repositories/organizacoes-da-plataforma.repository.js';

/** Uma empresa no painel da plataforma. */
export interface OrganizacaoDaPlataformaDto {
  readonly id: string;
  readonly razaoSocial: string;
  readonly nomeFantasia: string;
  /** CPF ou CNPJ normalizado, sempre em claro: só o admin da plataforma lê esta rota. */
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
  readonly status: StatusDaOrganizacao;
  readonly grupoId: string | null;
  readonly origemCadastro: 'plataforma' | 'auto';
  readonly aprovadoPor: string | null;
  readonly aprovadoEm: string | null;
  /** Autocadastro com o e-mail do admin de origem verificado; criada pela plataforma: true (S2.5). */
  readonly cadastroConfirmado: boolean;
  readonly versao: number;
  readonly criadoEm: string;
  readonly atualizadoEm: string;
  /** Ações da máquina da empresa válidas no estado atual. */
  readonly acoesPermitidas: readonly AcaoDaOrganizacao[];
}

/** Os dados de cadastro (o que a empresa informa), sem estado nem aprovação. */
type CadastroDaOrganizacao = Pick<OrganizacaoDaPlataformaDto, 'id' | 'documento' | CampoEditavel>;

/** Campo a campo, nunca a linha do banco. */
export class OrganizacaoDaPlataformaMapper {
  paraDto(dados: DadosDaOrganizacaoNaPlataforma, admin: AdminDaPlataforma): OrganizacaoDaPlataformaDto {
    return {
      ...this.cadastro(dados),
      status: dados.status,
      grupoId: dados.grupoId,
      origemCadastro: dados.origemCadastro,
      aprovadoPor: dados.aprovadoPor,
      aprovadoEm: dados.aprovadoEm?.toISOString() ?? null,
      cadastroConfirmado: dados.cadastroConfirmado,
      versao: dados.versao,
      criadoEm: dados.criadoEm.toISOString(),
      atualizadoEm: dados.atualizadoEm.toISOString(),
      acoesPermitidas: maquinaDaOrganizacao.acoesPermitidas({
        estado: dados.status,
        contexto: null,
        ator: adminComoAtor(admin.usuarioId),
        origem: 'painel',
      }),
    };
  }

  private cadastro(dados: DadosDaOrganizacaoNaPlataforma): CadastroDaOrganizacao {
    return {
      id: dados.id,
      razaoSocial: dados.razaoSocial,
      nomeFantasia: dados.nomeFantasia,
      documento: dados.documento,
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
    };
  }
}
