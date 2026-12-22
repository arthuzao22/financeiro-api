import type { DadosDaRegra } from '../../../domain/aprovacoes/regra-de-aprovacao.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';

/** Exatamente as 4 chaves que o banco compara com a regra viva (`docs/02` §5.10); pessoas só por id. */
export type NivelDoRetrato = Readonly<
  Record<'ordem' | 'aprovacoesMinimas' | 'usuarioIds' | 'papel', DadoAuditado>
>;

/** O `regra_snapshot` (jsonb). */
export type RetratoDaSolicitacao = Readonly<Record<string, DadoAuditado>>;

export function retratoDosNiveis(regra: DadosDaRegra): NivelDoRetrato[] {
  return regra.niveis.map(({ ordem, aprovacoesMinimas, usuarioIds, papel }) => ({
    ordem,
    aprovacoesMinimas,
    usuarioIds,
    papel,
  }));
}

/**
 * A regra como estava ao abrir a solicitação (D62 c): é sobre ele que a aprovação corre, mesmo que a
 * regra mude depois. Sem prioridade nem versão, que não decidem nada, e sem nome de pessoa.
 */
export function retratoDaSolicitacao(regra: DadosDaRegra): RetratoDaSolicitacao {
  return {
    id: regra.id,
    nome: regra.nome,
    valorMinimo: regra.valorMinimo?.paraDecimal() ?? null,
    valorMaximo: regra.valorMaximo?.paraDecimal() ?? null,
    categoriaIds: regra.categoriaIds,
    centroDeCustoIds: regra.centroDeCustoIds,
    niveis: retratoDosNiveis(regra),
  };
}
