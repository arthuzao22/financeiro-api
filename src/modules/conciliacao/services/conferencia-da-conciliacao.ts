import {
  exigirSomaIgual,
  type ItemAConciliar,
  LadoDaConciliacao,
  type LinhaAConciliar,
} from '../../../domain/conciliacao/lado-da-conciliacao.js';
import type { Tx } from '../../../infra/db/banco.js';
import { type AppError, ErroConflito, ErroRegra } from '../../../shared/errors/index.js';
import type { ContasParaConciliarService } from '../../contas-financeiras/services/contas-para-conciliar.service.js';
import type { LinhasPendentesService } from '../../extratos/services/linhas-pendentes.service.js';
import type { LivroAConciliarService } from '../../movimentacoes/services/livro-a-conciliar.service.js';
import type { EntradaConciliar } from '../validators/conciliar.validator.js';

export interface DependenciasDaConferencia {
  readonly contas: Pick<ContasParaConciliarService, 'travarAtiva'>;
  readonly extrato: Pick<LinhasPendentesService, 'escolhidas'>;
  readonly livro: Pick<LivroAConciliarService, 'escolhidas'>;
}

/** O que cada lado soma: iguais no total. */
export interface LadosConferidos {
  readonly extrato: LadoDaConciliacao;
  readonly livro: LadoDaConciliacao;
}

/** O que a pessoa escolheu, relido com a conta travada: existe nela e está livre. */
export interface ItensLivres {
  readonly linhas: readonly LinhaAConciliar[];
  readonly movimentacoes: readonly ItemAConciliar[];
}

function recusarSe(ids: readonly string[], recusa: (ids: readonly string[]) => AppError): void {
  if (ids.length > 0) throw recusa(ids);
}

/** Os que faltaram, na ordem do pedido. */
function ausentesDe(pedidos: readonly string[], lidos: readonly ItemAConciliar[]): string[] {
  const achados = new Set(lidos.map(({ id }) => id));
  return pedidos.filter((id) => !achados.has(id));
}

/** Os que a condição pega, na ordem do pedido. */
function quais<T extends ItemAConciliar>(
  pedidos: readonly string[],
  lidos: readonly T[],
  condicao: (item: T) => boolean,
): string[] {
  const pegos = new Set(lidos.filter(condicao).map(({ id }) => id));
  return pedidos.filter((id) => pegos.has(id));
}

/**
 * Trava a conta e relê tudo em outro comando: o que estava em curso nela já terminou e aparece. Recusas, nesta
 * ordem: `conta_inexistente`, `conta_inativa`, `extrato_linha_inexistente`, `extrato_linha_anulada`,
 * `movimentacao_inexistente` (422), `linha_ja_conciliada`, `movimentacao_ja_conciliada` (409) e
 * `conciliacao_soma_diferente` (422, RN-20). De outra empresa ou de outra conta é inexistente. Não olha a
 * distância entre as datas nem se o par foi sugerido: a pessoa escolheu.
 */
export class ConferenciaDaConciliacao {
  constructor(private readonly deps: DependenciasDaConferencia) {}

  async conferir(tx: Tx, organizacaoId: string, entrada: EntradaConciliar): Promise<LadosConferidos> {
    const { linhas, movimentacoes } = await this.exigirLivres(tx, organizacaoId, entrada);
    const lados = { extrato: LadoDaConciliacao.de(linhas), livro: LadoDaConciliacao.de(movimentacoes) };
    exigirSomaIgual(lados.extrato, lados.livro);
    return lados;
  }

  /** Todas as recusas menos a da soma. */
  async exigirLivres(tx: Tx, organizacaoId: string, entrada: EntradaConciliar): Promise<ItensLivres> {
    const { contaId, linhaIds, movimentacaoIds } = entrada;
    const { contas, extrato, livro } = this.deps;
    const conta = { organizacaoId, contaId };
    await contas.travarAtiva(tx, { organizacaoId, id: contaId });
    const linhas = await extrato.escolhidas(tx, conta, linhaIds);
    recusarSe(
      ausentesDe(linhaIds, linhas),
      (ids) => new ErroRegra('extrato_linha_inexistente', { linhaIds: ids }),
    );
    recusarSe(
      quais(linhaIds, linhas, ({ anulada }) => anulada),
      (ids) => new ErroRegra('extrato_linha_anulada', { linhaIds: ids }),
    );
    const movimentacoes = await livro.escolhidas(tx, conta, movimentacaoIds);
    recusarSe(
      ausentesDe(movimentacaoIds, movimentacoes),
      (ids) => new ErroRegra('movimentacao_inexistente', { movimentacaoIds: ids }),
    );
    this.recusarConciliados(entrada, linhas, movimentacoes);
    return { linhas, movimentacoes };
  }

  private recusarConciliados(
    { linhaIds, movimentacaoIds }: EntradaConciliar,
    linhas: readonly ItemAConciliar[],
    movimentacoes: readonly ItemAConciliar[],
  ): void {
    recusarSe(
      quais(linhaIds, linhas, ({ conciliado }) => conciliado),
      (ids) => new ErroConflito('linha_ja_conciliada', { linhaIds: ids }),
    );
    recusarSe(
      quais(movimentacaoIds, movimentacoes, ({ conciliado }) => conciliado),
      (ids) => new ErroConflito('movimentacao_ja_conciliada', { movimentacaoIds: ids }),
    );
  }
}
