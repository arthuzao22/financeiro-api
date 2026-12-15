import type { Papel } from '../../../domain/permissoes/catalogo.js';
import type { Modulo } from '../../../domain/permissoes/modulos.js';

export type ChaveDaEmpresa = 'matriz' | 'filial' | 'avulsa';

export interface EmpresaDoPlano {
  readonly chave: ChaveDaEmpresa;
  readonly razaoSocial: string;
  readonly nomeFantasia: string;
  /** CNPJ normalizado com DV válido (conferido por `Documento.criar` antes de gravar). */
  readonly documento: string;
  readonly noGrupo: boolean;
}

export interface VinculoDoPlano {
  readonly empresa: ChaveDaEmpresa;
  readonly papel: Papel;
}

export interface UsuarioDoPlano {
  /** Chave natural do usuário (único, citext). */
  readonly email: string;
  readonly nome: string;
  readonly adminPlataforma: boolean;
  readonly gestorDoGrupo: boolean;
  readonly vinculos: readonly VinculoDoPlano[];
}

/** Plano da plataforma (S2.3): proposta provisória da P-01, até a decisão dos planos. */
export interface PlanoDaPlataformaNoSeed {
  /** Chave natural (único em `planos_codigo_uk`). */
  readonly codigo: string;
  readonly nome: string;
  /** String decimal; ver `MENSALIDADE_PROVISORIA`. */
  readonly mensalidade: string;
  /** Só contratáveis: os sempre ativos não são gravados. */
  readonly modulos: readonly Modulo[];
}

export interface PlanoDoSeed {
  /** O nome é a chave natural do grupo no seed (a tabela não o torna único). */
  readonly grupo: { readonly nome: string; readonly titular: ChaveDaEmpresa };
  readonly empresas: readonly EmpresaDoPlano[];
  readonly usuarios: readonly UsuarioDoPlano[];
  readonly planos: readonly PlanoDaPlataformaNoSeed[];
}

/**
 * O zero é marcador, não preço: a P-01 (planos e preços) está aberta. Quem define a mensalidade é a
 * Zanart, pelo PATCH /plataforma/planos/:id.
 */
const MENSALIDADE_PROVISORIA = '0.00';

/** Módulos do plano Gestão (P-01): conciliação bancária, fluxo, DRE, aprovações e fiscal. */
const MODULOS_DA_GESTAO: readonly Modulo[] = ['bancario', 'fluxo_de_caixa', 'dre', 'aprovacoes', 'fiscal'];

/** Planos provisórios da P-01 (nome marcado), idempotentes por código. */
const PLANOS_PROVISORIOS: readonly PlanoDaPlataformaNoSeed[] = [
  {
    codigo: 'essencial',
    nome: 'Essencial (provisório, P-01)',
    mensalidade: MENSALIDADE_PROVISORIA,
    modulos: [],
  },
  {
    codigo: 'gestao',
    nome: 'Gestão (provisório, P-01)',
    mensalidade: MENSALIDADE_PROVISORIA,
    modulos: MODULOS_DA_GESTAO,
  },
  {
    codigo: 'grupo',
    nome: 'Grupo (provisório, P-01)',
    mensalidade: MENSALIDADE_PROVISORIA,
    modulos: [...MODULOS_DA_GESTAO, 'grupos', 'cobranca'],
  },
];

const SEM_VINCULO: readonly VinculoDoPlano[] = [];

function membro(email: string, nome: string, vinculos: readonly VinculoDoPlano[]): UsuarioDoPlano {
  return { email, nome, adminPlataforma: false, gestorDoGrupo: false, vinculos };
}

/**
 * Dados de demonstração do banco local (docs/04 P07). A matriz é a titular do grupo e tem um
 * usuário por papel; a filial e a avulsa, um admin cada. O gestor do grupo tem `leitura` na
 * filial: o consolidado parte da empresa ativa (`contextoGrupo`), então ele precisa de um vínculo
 * numa empresa do grupo.
 */
export const PLANO_DO_SEED: PlanoDoSeed = {
  grupo: { nome: 'Grupo Demo', titular: 'matriz' },
  empresas: [
    {
      chave: 'matriz',
      razaoSocial: 'Demo Matriz Ltda',
      nomeFantasia: 'Demo Matriz',
      documento: '11222333000181',
      noGrupo: true,
    },
    {
      chave: 'filial',
      razaoSocial: 'Demo Filial Ltda',
      nomeFantasia: 'Demo Filial',
      documento: '11222333000262',
      noGrupo: true,
    },
    {
      chave: 'avulsa',
      razaoSocial: 'Demo Avulsa Ltda',
      nomeFantasia: 'Demo Avulsa',
      documento: '44555666000181',
      noGrupo: false,
    },
  ],
  usuarios: [
    {
      email: 'admin@zflow.local',
      nome: 'Admin da Plataforma',
      adminPlataforma: true,
      gestorDoGrupo: false,
      vinculos: SEM_VINCULO,
    },
    {
      email: 'gestor.grupo@zflow.local',
      nome: 'Gestor do Grupo',
      adminPlataforma: false,
      gestorDoGrupo: true,
      vinculos: [{ empresa: 'filial', papel: 'leitura' }],
    },
    membro('admin.empresa@zflow.local', 'Admin da Matriz', [{ empresa: 'matriz', papel: 'admin_empresa' }]),
    membro('financeiro@zflow.local', 'Financeiro da Matriz', [{ empresa: 'matriz', papel: 'financeiro' }]),
    membro('aprovador@zflow.local', 'Aprovador da Matriz', [{ empresa: 'matriz', papel: 'aprovador' }]),
    membro('operador@zflow.local', 'Operador da Matriz', [{ empresa: 'matriz', papel: 'operador' }]),
    membro('leitura@zflow.local', 'Leitura da Matriz', [{ empresa: 'matriz', papel: 'leitura' }]),
    membro('admin.filial@zflow.local', 'Admin da Filial', [{ empresa: 'filial', papel: 'admin_empresa' }]),
    membro('admin.avulsa@zflow.local', 'Admin da Avulsa', [{ empresa: 'avulsa', papel: 'admin_empresa' }]),
  ],
  planos: PLANOS_PROVISORIOS,
};
