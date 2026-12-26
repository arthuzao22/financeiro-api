import type { Avulsa } from '../../../domain/baixas/avulsa.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { AlcadaService } from '../../aprovacoes/services/alcada.service.js';
import type { CentrosParaLancamentoService } from '../../centros-de-custo/services/centros-para-lancamento.service.js';
import type { ContasParaLancamentoService } from '../../contas-financeiras/services/contas-para-lancamento.service.js';
import type { CategoriasParaLancamentoService } from '../../plano-de-contas/services/categorias-para-lancamento.service.js';
import type { EntradaLancarAvulsa } from '../validators/lancar-avulsa.validator.js';
import type { AcessoBancario } from './acesso-bancario.js';
import type { PedidoNoLivro } from './pedido-no-livro.js';

export interface DependenciasDaConferenciaDaAvulsa {
  readonly categorias: Pick<CategoriasParaLancamentoService, 'travar'>;
  readonly centros: Pick<CentrosParaLancamentoService, 'travar'>;
  readonly contas: Pick<ContasParaLancamentoService, 'travar'>;
  readonly alcada: Pick<AlcadaService, 'regraPara'>;
  readonly acesso: Pick<AcessoBancario, 'reler'>;
}

/**
 * As travas e recusas de tarifa, rendimento e ajuste, na ordem global: categoria → centro → conta → módulo de
 * aprovações e regras (só na saída) → módulo bancario e próprio vínculo. A recusa por regra só sai depois do
 * vínculo: quem perdeu o acesso recebe 403, sem saber da regra.
 */
export class ConferenciaDaAvulsa {
  constructor(private readonly deps: DependenciasDaConferenciaDaAvulsa) {}

  async conferir(
    tx: Tx,
    { ator, entrada }: PedidoNoLivro<EntradaLancarAvulsa>,
    { movimentacao, naturezaExigida }: Avulsa,
  ): Promise<void> {
    const { categorias, centros, contas, acesso } = this.deps;
    const { organizacaoId } = ator;
    const { categoriaId, centroDeCustoId, contaId, dataEfetiva: data } = entrada;
    await categorias.travar(tx, { organizacaoId, categoriaId, naturezaExigida });
    if (centroDeCustoId !== null) await centros.travar(tx, { organizacaoId, centroDeCustoId });
    await contas.travar(tx, { organizacaoId, contaId, data });
    const exige = movimentacao.sentido === 'saida' && (await this.caiEmRegra(tx, organizacaoId, entrada));
    await acesso.reler(tx, ator);
    if (exige) throw new ErroRegra('saida_exige_aprovacao');
  }

  /** Como um título a pagar de mesmo valor, categoria e centro (D84 f); as regras ficam travadas. */
  private async caiEmRegra(
    tx: Tx,
    organizacaoId: string,
    { valor, categoriaId, centroDeCustoId }: EntradaLancarAvulsa,
  ): Promise<boolean> {
    const rateio = [{ categoriaId, centroDeCustoId }];
    const titulo = { tipo: 'pagar', valorTotal: valor, rateio } as const;
    const { regra } = await this.deps.alcada.regraPara(tx, { organizacaoId, emAprovacao: false, titulo });
    return regra !== null;
  }
}
