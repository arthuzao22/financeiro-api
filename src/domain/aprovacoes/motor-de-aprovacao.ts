import { ErroPermissao, ErroTransicao } from '../../shared/errors/index.js';
import type { Guard } from '../estados/tipos.js';
import type { Aprovador, Nivel } from './nivel.js';
import type { RegraDeAprovacao } from './regra-de-aprovacao.js';
import type { SelecaoDeRegra } from './selecao-de-regra.js';
import { maquinaDaSolicitacaoDeAprovacao, type AcaoDaSolicitacao } from './solicitacao-aprovacao.maquina.js';
import {
  aprovacoesNoNivel,
  type ContextoDaDecisao,
  type SolicitacaoEmDecisao,
} from './solicitacao-em-decisao.js';
import type { TituloParaAprovacao } from './titulo-para-aprovacao.js';

/** O que a aprovação causa: a ação da máquina e os números a gravar. */
export interface PassoDaAprovacao {
  readonly acao: Extract<AcaoDaSolicitacao, 'registrar_aprovacao' | 'avancar_nivel' | 'aprovar'>;
  /** Nível em que a decisão conta (`aprovacao_decisoes.nivel`). */
  readonly nivelDecidido: number;
  /** Nível da solicitação depois do passo (`solicitacoes_aprovacao.nivel_atual`). */
  readonly nivelAtual: number;
}

export interface PassoDaRejeicao {
  readonly nivelDecidido: number;
}

/**
 * Alçada do título (RN-08, RN-09, RN-12): escolhe a regra, confere quem decide e diz o próximo
 * passo. Puro: não grava, não pula nível e não confere permissão, versão nem justificativa (service
 * e executor). A segregação recusa com 403.
 */
export class MotorDeAprovacao {
  constructor(
    private readonly selecao: SelecaoDeRegra,
    private readonly guards: readonly Guard<ContextoDaDecisao>[],
  ) {}

  /** A regra que o título precisa cumprir, ou `null` (não precisa de aprovação). */
  regraPara(titulo: TituloParaAprovacao, regras: readonly RegraDeAprovacao[]): RegraDeAprovacao | null {
    return this.selecao.escolher(titulo, regras);
  }

  /** Conta a aprovação no nível atual; com o mínimo, avança ou, no último nível, aprova. */
  aprovar(solicitacao: SolicitacaoEmDecisao, aprovador: Aprovador): PassoDaAprovacao {
    this.exigirPendente(solicitacao, 'aprovar');
    const nivel = this.exigirAprovador(solicitacao, aprovador);
    const nivelDecidido = nivel.ordem;
    if (!nivel.atingido(aprovacoesNoNivel(solicitacao.decisoes, nivelDecidido) + 1)) {
      return { acao: 'registrar_aprovacao', nivelDecidido, nivelAtual: nivelDecidido };
    }
    if (nivelDecidido < solicitacao.niveis.length) {
      return { acao: 'avancar_nivel', nivelDecidido, nivelAtual: nivelDecidido + 1 };
    }
    return { acao: 'aprovar', nivelDecidido, nivelAtual: nivelDecidido };
  }

  /** Uma rejeição encerra a solicitação, seja qual for o mínimo do nível. */
  rejeitar(solicitacao: SolicitacaoEmDecisao, aprovador: Aprovador): PassoDaRejeicao {
    this.exigirPendente(solicitacao, 'rejeitar');
    return { nivelDecidido: this.exigirAprovador(solicitacao, aprovador).ordem };
  }

  /**
   * `true` exatamente quando `aprovar` e `rejeitar` não recusam. Não confere `titulos.aprovar`: quem
   * monta `acoesPermitidas` combina os dois. Solicitação corrompida também lança aqui (500).
   */
  podeDecidir(solicitacao: SolicitacaoEmDecisao, aprovador: Aprovador): boolean {
    if (solicitacao.status !== 'pendente') return false;
    return this.recusa(this.contexto(solicitacao, aprovador)) === undefined;
  }

  private exigirPendente(solicitacao: SolicitacaoEmDecisao, acao: AcaoDaSolicitacao): void {
    if (solicitacao.status === 'pendente') return;
    throw new ErroTransicao(maquinaDaSolicitacaoDeAprovacao.nome, acao, solicitacao.status);
  }

  /** Confere a segregação e devolve o nível atual. */
  private exigirAprovador(solicitacao: SolicitacaoEmDecisao, aprovador: Aprovador): Nivel {
    const contexto = this.contexto(solicitacao, aprovador);
    const recusado = this.recusa(contexto);
    if (recusado !== undefined) throw new ErroPermissao(recusado.codigo);
    return contexto.nivel;
  }

  private recusa(contexto: ContextoDaDecisao): Guard<ContextoDaDecisao> | undefined {
    return this.guards.find((guard) => !guard.permite(contexto));
  }

  /** Nível atual fora do retrato, ou anterior sem o mínimo, é dado corrompido (500), não do cliente. */
  private contexto(solicitacao: SolicitacaoEmDecisao, aprovador: Aprovador): ContextoDaDecisao {
    const nivel = solicitacao.niveis.find((candidato) => candidato.ordem === solicitacao.nivelAtual);
    if (nivel === undefined) throw new Error('Solicitação de aprovação com nível atual inexistente.');
    if (this.pulouNivel(solicitacao)) {
      throw new Error('Solicitação de aprovação com nível anterior não cumprido.');
    }
    return { solicitacao, nivel, aprovador };
  }

  /** Nunca se decide um nível sem os anteriores cumpridos (RN-08). */
  private pulouNivel({ niveis, nivelAtual, decisoes }: SolicitacaoEmDecisao): boolean {
    return niveis.some(
      (nivel) => nivel.ordem < nivelAtual && !nivel.atingido(aprovacoesNoNivel(decisoes, nivel.ordem)),
    );
  }
}
