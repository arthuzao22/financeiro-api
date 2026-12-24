import { montarNiveis } from '../../../domain/aprovacoes/montar-niveis.js';
import type {
  DecisaoRegistrada,
  SolicitacaoEmDecisao,
} from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { LeitorDaSolicitacao } from '../mappers/solicitacao-de-aprovacao.mapper.js';
import type { AlcadaDaSolicitacao, SolicitacaoLida } from '../repositories/solicitacoes.repository.js';
import type { TituloEmAprovacao } from '../repositories/titulo-em-aprovacao.repository.js';

export const PERMISSAO_DE_APROVAR = 'titulos.aprovar';

/**
 * Os módulos com que o worker calcula as permissões: havendo pendente, o de aprovações vale mesmo com a
 * assinatura vencida (D64 e).
 */
export const MODULOS_COM_PENDENTE = ModulosAtivos.semAssinatura().com('aprovacoes');

/** A solicitação com o que decide quem pode agir nela. */
export interface Situacao {
  readonly solicitacao: SolicitacaoLida;
  readonly titulo: Pick<TituloEmAprovacao, 'criadorId' | 'editoresSensiveisIds'>;
  readonly decisoes: readonly DecisaoRegistrada[];
}

/** A pendente sempre tem retrato e nível (CHECK do banco): sem eles é defeito nosso. */
export function alcadaDe({ alcada }: SolicitacaoLida): AlcadaDaSolicitacao {
  if (alcada === null) throw new Error('Solicitação de aprovação sem o retrato da regra.');
  return alcada;
}

export function emDecisao({ solicitacao, titulo, decisoes }: Situacao): SolicitacaoEmDecisao {
  const { niveis, nivelAtual } = alcadaDe(solicitacao);
  return {
    status: solicitacao.status,
    nivelAtual,
    niveis: montarNiveis(niveis),
    decisoes,
    criadorId: titulo.criadorId,
    editoresSensiveisIds: titulo.editoresSensiveisIds,
    solicitantesIds: solicitacao.excesso?.solicitantesIds ?? [],
  };
}

/** Quem lê, pelo `Ator` da requisição (o módulo é o efetivo). O sistema não lê aprovações. */
export function leitorDe(ator: Ator): LeitorDaSolicitacao {
  const { usuarioId, papel } = ator;
  if (usuarioId === null || papel === 'sistema') throw new Error('Leitura de aprovações sem usuário.');
  return { usuarioId, papel, pode: ator.pode(PERMISSAO_DE_APROVAR) };
}
