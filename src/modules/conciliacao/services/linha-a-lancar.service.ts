import type { Tx } from '../../../infra/db/banco.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type {
  LinhaDoExtrato,
  LinhasPendentesService,
} from '../../extratos/services/linhas-pendentes.service.js';
import type { LivroAConciliarService } from '../../movimentacoes/services/livro-a-conciliar.service.js';

export interface DependenciasDaLinhaALancar {
  readonly extrato: Pick<LinhasPendentesService, 'buscar'>;
  readonly livro: Pick<LivroAConciliarService, 'criadaPelaLinha'>;
}

export interface ChaveDaLinha {
  readonly organizacaoId: string;
  readonly id: string;
}

/** A linha do extrato que ainda pode virar um lançamento. */
export class LinhaALancarService {
  constructor(private readonly deps: DependenciasDaLinhaALancar) {}

  /**
   * Recusas, nesta ordem: 404 (também de outra empresa), 422 `extrato_linha_anulada`, 409 `linha_ja_conciliada` e
   * 409 `linha_ja_lancada`: a conciliação dela foi desfeita e a movimentação criada continua no livro (RN-19);
   * outra repetiria o dinheiro. Conta, data e valor não mudam nunca; o resto só é definitivo com a conta travada.
   */
  async exigirLivre(tx: Tx, chave: ChaveDaLinha): Promise<LinhaDoExtrato> {
    const { organizacaoId, id: linhaId } = chave;
    const linha = await this.deps.extrato.buscar(tx, chave);
    if (linha === null) throw new ErroNaoEncontrado('Linha do extrato');
    if (linha.anulada) throw new ErroRegra('extrato_linha_anulada', { linhaIds: [linhaId] });
    if (linha.conciliado) throw new ErroConflito('linha_ja_conciliada', { linhaIds: [linhaId] });
    const { contaId } = linha;
    const movimentacaoId = await this.deps.livro.criadaPelaLinha(tx, { organizacaoId, contaId, linhaId });
    if (movimentacaoId !== null) throw new ErroConflito('linha_ja_lancada', { linhaId, movimentacaoId });
    return linha;
  }
}
