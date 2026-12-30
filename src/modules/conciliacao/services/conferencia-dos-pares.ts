import {
  type ItemAConciliar,
  LadoDaConciliacao,
  type LinhaAConciliar,
} from '../../../domain/conciliacao/lado-da-conciliacao.js';
import type { ParSugerido } from '../../../domain/conciliacao/pares-da-sugestao.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { LivroAConciliarService } from '../../movimentacoes/services/livro-a-conciliar.service.js';
import type { EntradaAceitarSugestoes } from '../validators/aceitar-sugestoes.validator.js';
import type { ConferenciaDaConciliacao, LadosConferidos } from './conferencia-da-conciliacao.js';

export interface DependenciasDosPares {
  readonly conferencia: Pick<ConferenciaDaConciliacao, 'exigirLivres'>;
  readonly livro: Pick<LivroAConciliarService, 'estornadas'>;
}

export interface ParConferido {
  readonly par: ParSugerido;
  readonly lados: LadosConferidos;
}

function recusarPares(codigo: string, pares: readonly ParSugerido[]): void {
  if (pares.length > 0) throw new ErroRegra(codigo, { pares });
}

const ladoDe = (itens: readonly ItemAConciliar[], id: string): LadoDaConciliacao =>
  LadoDaConciliacao.de(itens.filter((item) => item.id === id));

const comLados = (
  par: ParSugerido,
  linhas: readonly LinhaAConciliar[],
  movimentacoes: readonly ItemAConciliar[],
): ParConferido => ({
  par,
  lados: { extrato: ladoDe(linhas, par.linhaId), livro: ladoDe(movimentacoes, par.movimentacaoId) },
});

/**
 * Os pares do lote com a conta já travada. Às recusas de `ConferenciaDaConciliacao`, com os ids de todos os
 * pares, somam-se `sugestao_mudou`, se alguma movimentação foi estornada depois da avaliação (a estornada nunca é
 * `alta`), e a soma conferida par a par (RN-20): a do lote esconderia dois erros que se compensam.
 */
export class ConferenciaDosPares {
  constructor(private readonly deps: DependenciasDosPares) {}

  async conferir(
    tx: Tx,
    organizacaoId: string,
    { contaId, pares }: EntradaAceitarSugestoes,
  ): Promise<readonly ParConferido[]> {
    const movimentacaoIds = pares.map((par) => par.movimentacaoId);
    const todos = { contaId, linhaIds: pares.map((par) => par.linhaId), movimentacaoIds };
    const { linhas, movimentacoes } = await this.deps.conferencia.exigirLivres(tx, organizacaoId, todos);
    const estornadas = new Set(await this.deps.livro.estornadas(tx, organizacaoId, movimentacaoIds));
    recusarPares(
      'sugestao_mudou',
      pares.filter((par) => estornadas.has(par.movimentacaoId)),
    );
    const conferidos = pares.map((par) => comLados(par, linhas, movimentacoes));
    const diferentes = conferidos.filter(({ lados }) => !lados.extrato.total.igual(lados.livro.total));
    recusarPares(
      'conciliacao_soma_diferente',
      diferentes.map(({ par }) => par),
    );
    return conferidos;
  }
}
