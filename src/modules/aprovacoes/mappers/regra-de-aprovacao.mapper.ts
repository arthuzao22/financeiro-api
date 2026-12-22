import { avisosDaRegra, type AvisoDaRegra } from '../../../domain/aprovacoes/avisos-da-regra.js';
import { montarNiveis } from '../../../domain/aprovacoes/montar-niveis.js';
import type { Aprovador, DadosDoNivel } from '../../../domain/aprovacoes/nivel.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';

/** Ações que o painel mostra; as três são o `PATCH` da regra (desativar = `ativo: false`). */
export const ACOES_DA_REGRA = ['alterar', 'desativar', 'ativar'] as const;
export type AcaoDaRegra = (typeof ACOES_DA_REGRA)[number];

const PERMISSAO_DE_CONFIGURAR = 'aprovacoes.configurar';

/** O que a regra cita, com o nome de hoje. */
export interface ReferenciasDasRegras {
  readonly categorias: ReadonlyMap<string, string>;
  readonly centros: ReadonlyMap<string, string>;
  /** Quem tem vínculo com a empresa; nome null no convidado. */
  readonly pessoas: ReadonlyMap<string, string | null>;
  /** Quem pode aprovar título hoje. */
  readonly aptos: readonly Aprovador[];
}

export interface ItemComNome {
  readonly id: string;
  readonly nome: string;
}

export interface AprovadorDoNivelDto {
  readonly id: string;
  /** null enquanto a pessoa é só convidada. */
  readonly nome: string | null;
}

export interface NivelDaRegraDto {
  readonly ordem: number;
  readonly aprovacoesMinimas: number;
  readonly papel: Papel | null;
  readonly usuarios: readonly AprovadorDoNivelDto[];
}

/** Uma regra de aprovação no painel. Dinheiro como string decimal. */
export interface RegraDeAprovacaoDto {
  readonly id: string;
  readonly nome: string;
  readonly prioridade: number;
  readonly ativo: boolean;
  readonly tipoTitulo: TipoDoTitulo;
  readonly valorMinimo: string | null;
  readonly valorMaximo: string | null;
  readonly categorias: readonly ItemComNome[];
  readonly centrosDeCusto: readonly ItemComNome[];
  readonly niveis: readonly NivelDaRegraDto[];
  readonly avisos: readonly AvisoDaRegra[];
  readonly versao: number;
  readonly acoesPermitidas: readonly AcaoDaRegra[];
}

/** O banco garante que todo id das listas é da empresa: sem nome é dado corrompido (500). */
function comNomes(ids: readonly string[], nomes: ReadonlyMap<string, string>): ItemComNome[] {
  return ids.map((id) => {
    const nome = nomes.get(id);
    if (nome === undefined) throw new Error('Regra de aprovação cita categoria ou centro inexistente.');
    return { id, nome };
  });
}

function nivelDto(nivel: DadosDoNivel, { pessoas }: ReferenciasDasRegras): NivelDaRegraDto {
  return {
    ordem: nivel.ordem,
    aprovacoesMinimas: nivel.aprovacoesMinimas,
    papel: nivel.papel,
    usuarios: nivel.usuarioIds.map((id) => ({ id, nome: pessoas.get(id) ?? null })),
  };
}

function acoesDe(ativo: boolean, ator: Ator): readonly AcaoDaRegra[] {
  if (!ator.pode(PERMISSAO_DE_CONFIGURAR)) return [];
  return ativo ? ['alterar', 'desativar'] : ['alterar', 'ativar'];
}

/** Campo a campo, nunca a linha do banco; de pessoa, só id e nome. */
export class RegraDeAprovacaoMapper {
  paraDto(regra: RegraGravada, referencias: ReferenciasDasRegras, ator: Ator): RegraDeAprovacaoDto {
    return {
      id: regra.id,
      nome: regra.nome,
      prioridade: regra.prioridade,
      ativo: regra.ativo,
      tipoTitulo: regra.tipoTitulo,
      valorMinimo: regra.valorMinimo?.paraDecimal() ?? null,
      valorMaximo: regra.valorMaximo?.paraDecimal() ?? null,
      categorias: comNomes(regra.categoriaIds, referencias.categorias),
      centrosDeCusto: comNomes(regra.centroDeCustoIds, referencias.centros),
      niveis: regra.niveis.map((nivel) => nivelDto(nivel, referencias)),
      avisos: avisosDaRegra(montarNiveis(regra.niveis), referencias.aptos),
      versao: regra.versao,
      acoesPermitidas: acoesDe(regra.ativo, ator),
    };
  }
}
