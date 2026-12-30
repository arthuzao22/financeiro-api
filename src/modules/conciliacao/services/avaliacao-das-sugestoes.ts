import { chaveDoAlvo, semRepetir } from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import type { LinhaPendente } from '../../../domain/conciliacao/candidata.js';
import {
  linhasQueCabem,
  passaDoLimite,
  temSugestoes,
} from '../../../domain/conciliacao/limites-das-sugestoes.js';
import type {
  PontuadorDeConciliacao,
  SugestoesDaLinha,
} from '../../../domain/conciliacao/pontuador-de-conciliacao.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ContaDoExtratoGravado } from '../../extratos/services/linhas-pendentes.service.js';
import { daMovimentacao, daParcela } from './candidatas-da-linha.js';
import type { DisputaLida, DisputasService } from './disputas.service.js';

/** Conta com 200 mil linhas leva cerca de 2 s; com o banco ocupado, passaria dos 5 s padrão. */
export const DURACAO_DA_AVALIACAO_MS = 15_000;
/** São várias leituras: uma conciliação entre elas daria sugestão de quem já saiu. */
export const NUM_RETRATO_SO = { retratoUnico: true, timeoutMs: DURACAO_DA_AVALIACAO_MS } as const;

export interface LeituraDasSugestoes {
  /** As primeiras das pedidas que couberam nos limites; ao menos uma, se houver. */
  readonly linhas: readonly LinhaPendente[];
  /** Só as que têm o que sugerir. */
  readonly disputas: readonly DisputaLida[];
  /** Os alvos que passam do limite. */
  readonly demais: ReadonlySet<string>;
}

export interface LinhaAvaliada extends SugestoesDaLinha {
  readonly linha: LinhaPendente;
  /** De onde vêm os dados das sugestões; `null` se não há nenhuma candidata lida. */
  readonly disputa: DisputaLida | null;
  readonly candidatasDemais: boolean;
}

/**
 * As sugestões de uma lista de linhas pendentes, o mesmo cálculo em `GET /conciliacao/sugestoes` e no aceite em
 * lote: o resultado de uma linha não depende das outras da lista, desde que ela caiba nos limites.
 */
export class AvaliacaoDasSugestoes {
  constructor(
    private readonly disputas: Pick<DisputasService, 'medir' | 'ler'>,
    private readonly pontuador: PontuadorDeConciliacao,
  ) {}

  /** Mede, vê o que cabe e lê só isso. Em `NUM_RETRATO_SO`. */
  async ler(
    tx: Tx,
    conta: ContaDoExtratoGravado,
    pedidas: readonly LinhaPendente[],
  ): Promise<LeituraDasSugestoes> {
    const medidas = await this.disputas.medir(tx, conta, semRepetir(pedidas));
    const porAlvo = new Map(medidas.map((disputa) => [chaveDoAlvo(disputa.alvo), disputa]));
    const linhas = linhasQueCabem(pedidas, (alvo) => porAlvo.get(chaveDoAlvo(alvo)));
    const dasLinhas = new Set(linhas.map(chaveDoAlvo));
    const aLer = medidas.filter(
      (disputa) => dasLinhas.has(chaveDoAlvo(disputa.alvo)) && temSugestoes(disputa),
    );
    const disputas = await this.disputas.ler(tx, conta, aLer);
    const demais = new Set(medidas.filter(passaDoLimite).map(({ alvo }) => chaveDoAlvo(alvo)));
    return { linhas, disputas, demais };
  }

  /** Uma por linha lida, na ordem delas. Só memória: pode rodar fora da transação. */
  pontuar({ linhas, disputas, demais }: LeituraDasSugestoes): readonly LinhaAvaliada[] {
    const lidas = new Map(linhas.map((linha) => [linha.id, linha]));
    const porAlvo = new Map(disputas.map((disputa) => [chaveDoAlvo(disputa.alvo), disputa]));
    const sugeridas = new Map(
      disputas.map((disputa) => [disputa, new Map(this.daDisputa(disputa, lidas).map(comoPar))]),
    );
    return linhas.map((linha) => {
      const chave = chaveDoAlvo(linha);
      const disputa = porAlvo.get(chave) ?? null;
      const sugestoes = disputa === null ? [] : (sugeridas.get(disputa)?.get(linha.id) ?? []);
      return { linhaId: linha.id, linha, sugestoes, disputa, candidatasDemais: demais.has(chave) };
    });
  }

  /**
   * Um dia e valor por vez, com todas as linhas pendentes que disputam as movimentações dele. A descrição só
   * pesa na própria linha, e a de quem não foi pedida não foi lida.
   */
  private daDisputa(
    { movimentacoes, parcelas, linhas }: DisputaLida,
    lidas: ReadonlyMap<string, LinhaPendente>,
  ): readonly SugestoesDaLinha[] {
    const candidatas = [...movimentacoes.map(daMovimentacao), ...parcelas.map(daParcela)];
    const pendentes = linhas.map((linha) => lidas.get(linha.id) ?? { ...linha, descricao: '' });
    return this.pontuador.sugerir(pendentes, candidatas);
  }
}

function comoPar({ linhaId, sugestoes }: SugestoesDaLinha): [string, SugestoesDaLinha['sugestoes']] {
  return [linhaId, sugestoes];
}
