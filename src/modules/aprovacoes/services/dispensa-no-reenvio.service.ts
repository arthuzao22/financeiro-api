import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { CondicoesDaRejeitadaRepository } from '../repositories/condicoes-da-rejeitada.repository.js';
import type { AlcadaService, ResultadoDaAlcada, RegraGravada, TituloNaAlcada } from './alcada.service.js';

export interface DependenciasDaDispensaNoReenvio {
  readonly alcada: Pick<AlcadaService, 'contratada' | 'cabeNa'>;
  readonly rejeitadas: Pick<CondicoesDaRejeitadaRepository, 'daUltima'>;
}

export interface TituloReenviado {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly titulo: TituloNaAlcada;
}

/**
 * O título rejeitado que é reenviado volta à aprovação ou é dispensado dela? (S5.7; D61 f, D64 g, D67.)
 * O banco não confere a dispensa: a garantia de que nenhum título com regra aplicável abre é daqui.
 */
export class DispensaNoReenvioService {
  constructor(private readonly deps: DependenciasDaDispensaNoReenvio) {}

  /**
   * A regra a cumprir, ou `null` = dispensado. `alcada`: o que `regraPara` achou nesta transação **com
   * `emAprovacao: true`**, para as regras valerem mesmo com o módulo desligado. Recusa com 422:
   * `aprovacoes_desligadas` (cai numa regra, mas o módulo não está contratado) e `sem_regra_aplicavel`
   * (nenhuma regra de hoje, mas o título ainda cabe na que o rejeitou: bastaria desativá-la para abrir).
   */
  async regraACumprir(
    tx: Tx,
    reenviado: TituloReenviado,
    alcada: ResultadoDaAlcada,
  ): Promise<RegraGravada | null> {
    const { organizacaoId, titulo } = reenviado;
    if (alcada.situacao === 'com_regra') {
      if (await this.deps.alcada.contratada(tx, organizacaoId)) return alcada.regra;
      throw new ErroRegra('aprovacoes_desligadas');
    }
    if (alcada.situacao !== 'sem_regra') throw new Error('Reenvio sem consultar as regras de aprovação.');
    const rejeitada = await this.deps.rejeitadas.daUltima(tx, reenviado);
    if (await this.deps.alcada.cabeNa(tx, { organizacaoId, titulo }, rejeitada)) {
      throw new ErroRegra('sem_regra_aplicavel');
    }
    return null;
  }
}
