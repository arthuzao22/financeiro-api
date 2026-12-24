import type { Ator } from '../../../domain/permissoes/ator.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { PessoaDaEmpresa } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { TituloEmAprovacao } from '../repositories/titulo-em-aprovacao.repository.js';
import type { PassoDaDecisao } from './decisao-pretendida.js';
import type { Situacao } from './situacao-da-solicitacao.js';

/** Quem decide e de onde (para a auditoria). */
export interface Autoria {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
}

/** Tudo lido depois das travas. */
export interface SituacaoTravada extends Situacao {
  readonly titulo: TituloEmAprovacao;
}

/** A decisão já aceita: só falta gravar. */
export interface DecisaoAceita {
  readonly situacao: SituacaoTravada;
  readonly aprovador: PessoaDaEmpresa;
  readonly passo: PassoDaDecisao;
}
