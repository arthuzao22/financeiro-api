import type { Avulsa } from '../../../domain/baixas/avulsa.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { AlcadaService } from '../../aprovacoes/services/alcada.service.js';
import type { CentrosParaLancamentoService } from '../../centros-de-custo/services/centros-para-lancamento.service.js';
import type { ContasParaLancamentoService } from '../../contas-financeiras/services/contas-para-lancamento.service.js';
import type { CategoriasParaLancamentoService } from '../../plano-de-contas/services/categorias-para-lancamento.service.js';
import type { DetalhesDaAvulsa } from '../mappers/avulsa.mapper.js';
import type { AcessoBancario } from './acesso-bancario.js';

export interface AvulsaAConferir {
  readonly ator: Ator;
  readonly detalhes: Pick<DetalhesDaAvulsa, 'categoriaId' | 'centroDeCustoId'>;
  /** Além de `bancario.movimentar`. */
  readonly exigeTambem: readonly PermissaoDaEmpresa[];
}

/** O que a regra de aprovação olha. */
interface SaidaNaAlcada {
  readonly organizacaoId: string;
  readonly valor: Dinheiro;
  readonly detalhes: AvulsaAConferir['detalhes'];
}

export interface DependenciasDaConferenciaDaAvulsa {
  readonly categorias: Pick<CategoriasParaLancamentoService, 'travar'>;
  readonly centros: Pick<CentrosParaLancamentoService, 'travar'>;
  readonly contas: Pick<ContasParaLancamentoService, 'travar'>;
  readonly alcada: Pick<AlcadaService, 'regraPara'>;
  readonly acesso: Pick<AcessoBancario, 'reler'>;
}

/**
 * As travas e recusas de tarifa, rendimento e ajuste, na ordem global: categoria → centro → conta → módulo de
 * aprovações e regras (só em `passaPorAprovacao`) → módulo bancario e próprio vínculo. A recusa por
 * regra só sai depois do vínculo: quem perdeu o acesso recebe 403, sem saber da regra.
 */
export class ConferenciaDaAvulsa {
  constructor(private readonly deps: DependenciasDaConferenciaDaAvulsa) {}

  async conferir(
    tx: Tx,
    { ator, detalhes, exigeTambem }: AvulsaAConferir,
    { movimentacao, naturezaExigida, passaPorAprovacao }: Avulsa,
  ): Promise<void> {
    const { categorias, centros, contas, acesso } = this.deps;
    const { organizacaoId } = ator;
    const { categoriaId, centroDeCustoId } = detalhes;
    const { contaId, dataEfetiva: data, valor } = movimentacao;
    await categorias.travar(tx, { organizacaoId, categoriaId, naturezaExigida });
    if (centroDeCustoId !== null) await centros.travar(tx, { organizacaoId, centroDeCustoId });
    await contas.travar(tx, { organizacaoId, contaId, data });
    const exige = passaPorAprovacao && (await this.caiEmRegra(tx, { organizacaoId, valor, detalhes }));
    await acesso.reler(tx, ator, exigeTambem);
    if (exige) throw new ErroRegra('saida_exige_aprovacao');
  }

  /** Como um título a pagar de mesmo valor, categoria e centro (D84 f); as regras ficam travadas. */
  private async caiEmRegra(
    tx: Tx,
    { organizacaoId, valor, detalhes: { categoriaId, centroDeCustoId } }: SaidaNaAlcada,
  ): Promise<boolean> {
    const rateio = [{ categoriaId, centroDeCustoId }];
    const titulo = { tipo: 'pagar', valorTotal: valor, rateio } as const;
    const { regra } = await this.deps.alcada.regraPara(tx, { organizacaoId, emAprovacao: false, titulo });
    return regra !== null;
  }
}
