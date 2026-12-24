import type { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import type { Aprovador } from '../../../domain/aprovacoes/nivel.js';
import type { AcaoDaSolicitacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { SolicitacaoEmDecisao } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';

/** O que uma decisão aceita grava. */
export interface PassoDaDecisao {
  readonly decisao: 'aprovar' | 'rejeitar';
  /** Ação da máquina da solicitação. */
  readonly acao: Extract<AcaoDaSolicitacao, 'registrar_aprovacao' | 'avancar_nivel' | 'aprovar' | 'rejeitar'>;
  readonly nivelDecidido: number;
  /** Só ao avançar; `null` = o nível atual fica. */
  readonly proximoNivel: number | null;
  /** Encerra a solicitação; o que muda fora dela é do `EfeitoDaDecisao`. */
  readonly encerra: boolean;
  readonly justificativa: string | null;
}

/** Aprovar ou rejeitar, na versão que a pessoa leu. */
export interface DecisaoPretendida {
  readonly decisao: PassoDaDecisao['decisao'];
  readonly versao: number;
  /** O passo, ou a recusa: primeiro a segregação (403, RN-08), depois a justificativa (422, RN-12). */
  readonly planejar: (
    motor: MotorDeAprovacao,
    solicitacao: SolicitacaoEmDecisao,
    aprovador: Aprovador,
  ) => PassoDaDecisao;
}

export function aprovacaoPretendida(versao: number): DecisaoPretendida {
  return {
    decisao: 'aprovar',
    versao,
    planejar: (motor, solicitacao, aprovador): PassoDaDecisao => {
      const { acao, nivelDecidido, nivelAtual } = motor.aprovar(solicitacao, aprovador);
      return {
        decisao: 'aprovar',
        acao,
        nivelDecidido,
        proximoNivel: acao === 'avancar_nivel' ? nivelAtual : null,
        encerra: acao === 'aprovar',
        justificativa: null,
      };
    },
  };
}

export function rejeicaoPretendida(versao: number, justificativa: string | undefined): DecisaoPretendida {
  return {
    decisao: 'rejeitar',
    versao,
    planejar: (motor, solicitacao, aprovador): PassoDaDecisao => {
      const { nivelDecidido } = motor.rejeitar(solicitacao, aprovador);
      return {
        decisao: 'rejeitar',
        acao: 'rejeitar',
        nivelDecidido,
        proximoNivel: null,
        encerra: true,
        justificativa: exigirJustificativa(justificativa),
      };
    },
  };
}
