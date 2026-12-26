import { exigirDentroDoLimite } from '../../../domain/baixas/limite-de-encargos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { chaveDerivada } from '../../../infra/idempotencia/chave-derivada.js';
import { ErroConflito } from '../../../shared/errors/index.js';
import type {
  PedidosDeExcessoService,
  SolicitacaoTravada,
} from '../../aprovacoes/services/pedidos-de-excesso.service.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type {
  LivroDaBaixaService,
  MovimentacaoGravada,
} from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { TituloSobBaixaService } from '../../titulos/services/titulo-sob-baixa.service.js';
import { baixaRepetida } from './baixa-repetida.js';
import type { ComprovanteDoPedido } from './comprovante-do-pedido.js';
import type { BaixasConferidas, ConferenciaDaBaixa } from './conferencia-da-baixa.js';
import type { BaixasEmCurso, BaixasGravadas, FachadaDaBaixa } from './fachada-da-baixa.js';
import type { GravacaoDaBaixa } from './gravacao-da-baixa.js';
import { type BaixaConferida, type TituloConferido, tituloTravado } from './itens-da-baixa.js';
import type { LeitorDoFuso } from './leitor-do-fuso.js';
import {
  type LimiteDaBaixaService,
  limiteDaParcela,
  type LimitesPorParcela,
} from './limite-da-baixa.service.js';
import { parcelasDoPedido, type PedidoDeBaixas } from './pedido-de-baixas.js';
import { avaliar, type RecusaDoItem, recusasDe } from './recusas-da-baixa.js';

export interface DependenciasDoNucleo<Relido, Resposta> {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly titulos: Pick<TituloSobBaixaService, 'travarVarios' | 'cadastrosAlterados' | 'titulosDasParcelas'>;
  readonly livro: Pick<LivroDaBaixaService, 'buscarPorChave' | 'conferirFechamento'>;
  /** Com as mesmas `recusas` da fachada. */
  readonly conferencia: Pick<ConferenciaDaBaixa, 'conferir'>;
  readonly comprovantes: Pick<ComprovanteDoPedido, 'conferir' | 'mesmoDaBaixa'>;
  readonly limite: Pick<LimiteDaBaixaService, 'preparar'>;
  readonly excessos: Pick<PedidosDeExcessoService, 'travarPendentes'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
  readonly gravacao: Pick<GravacaoDaBaixa, 'gravar'>;
  readonly fuso: LeitorDoFuso;
  readonly agora: () => Date;
  readonly fachada: FachadaDaBaixa<Relido, Resposta>;
}

/** As das rotas de baixa, relidas com o vínculo travado: quem perdeu uma enquanto esperava não baixa. */
const PERMISSOES = ['baixas.registrar', 'titulos.ver'] as const;
/** A baixa grava uma movimentação só. */
const PERNA = 'baixa';

/** A chave do livro de um pedido (docs/02 §7). */
export function chaveDoLivro(
  operacao: string,
  { ator, chave }: Pick<PedidoDeBaixas, 'ator' | 'chave'>,
): string {
  return chaveDerivada({ usuarioId: ator.noBanco().usuarioId, operacao, chave, perna: PERNA });
}

function exigirNaoEstornada({ id: movimentacaoId, estornoId }: MovimentacaoGravada): void {
  if (estornoId !== null) throw new ErroConflito('baixa_estornada', { movimentacaoId });
}

function exigirNoLimite({ parcela, baixa }: BaixaConferida, limites: LimitesPorParcela): void {
  const { limite, anteriores } = limiteDaParcela(limites, parcela.id);
  exigirDentroDoLimite(limite.conferir(anteriores, { ...baixa.alocacao, data: baixa.data }));
}

/** Quem passa do limite de multa e juros, na ordem do corpo. */
function acimaDoLimite(titulos: readonly TituloConferido[], limites: LimitesPorParcela): RecusaDoItem[] {
  const baixas = titulos.flatMap(({ titulo: { id: tituloId }, baixas: doTitulo }) =>
    doTitulo.map((conferida) => ({ tituloId, conferida })),
  );
  const avaliadas = baixas.map(({ tituloId, conferida }) =>
    avaliar({ tituloId, parcelaId: conferida.parcela.id }, () => {
      exigirNoLimite(conferida, limites);
    }),
  );
  return recusasDe(avaliadas);
}

/** Os títulos que a trava não devolveu: não existem na empresa. */
function ausentes(emCurso: BaixasEmCurso): RecusaDoItem[] {
  const { titulos } = emCurso.pedido;
  return recusasDe(
    titulos.map((item) => avaliar({ tituloId: item.tituloId }, () => tituloTravado(emCurso, item))),
  );
}

/**
 * A baixa de uma ou mais parcelas, de um ou mais títulos, numa movimentação só (S6.4b, S6.5, S6.6; RN-01,
 * RN-04, RN-09, RN-13, RN-18, D69, D70, D74 e, D74 i, D75, D78, D80, D82). O que muda por rota é a `fachada`.
 * Uma transação `comTenant`, um comando por nível de trava: todos os títulos → chave do livro, antes da
 * versão → `ConferenciaDaBaixa` → arquivo do comprovante, antes do limite para ninguém pedir aprovação de um
 * pagamento que cairia por ele → `LimiteDaBaixaService`, que só trava e lê → os pedidos de excesso pendentes
 * das parcelas que se liquidam → o próprio vínculo, a última trava (403) → recusa do limite → aviso de
 * cadastro alterado (D79) → `GravacaoDaBaixa` → conferências antecipadas. NUNCA repita o fluxo de um título
 * em laço: título 1 → conta → título 2 dá impasse.
 */
export class NucleoDaBaixa<Relido, Resposta> {
  constructor(private readonly deps: DependenciasDoNucleo<Relido, Resposta>) {}

  async registrar(pedido: PedidoDeBaixas): Promise<Resposta> {
    const { ator } = pedido;
    const { banco, livro, fachada } = this.deps;
    const { organizacaoId } = ator;
    const chaveIdempotencia = chaveDoLivro(fachada.operacao, pedido);
    return banco.comTenant(
      ator.noBanco(),
      async (tx) => {
        const emCurso = await this.travar(tx, pedido);
        const gravada = await livro.buscarPorChave(tx, { organizacaoId, chaveIdempotencia });
        return gravada === null
          ? this.baixar(tx, emCurso, chaveIdempotencia)
          : this.repetir(tx, emCurso, gravada);
      },
      fachada.transacao,
    );
  }

  /** Os ausentes são recusados depois, com as outras recusas dos itens. */
  private async travar(tx: Tx, pedido: PedidoDeBaixas): Promise<BaixasEmCurso> {
    const { fuso, agora, titulos } = this.deps;
    const { organizacaoId } = pedido.ator;
    const hoje = DataDeNegocio.hoje(agora(), await fuso.ler(tx, organizacaoId));
    const ids = pedido.titulos.map(({ tituloId }) => tituloId);
    const travados = await titulos.travarVarios(tx, { organizacaoId, ids });
    return { pedido, travados: new Map(travados.map((titulo) => [titulo.id, titulo])), hoje };
  }

  /**
   * A chave já baixou. Mesmo pedido: a baixa gravada e os títulos de agora, sem gravar nem auditar. Outro
   * conteúdo, comprovante que nunca foi ligado a ela ou a mesma parcela em outro título: 409, nunca sucesso.
   * Mesmo pedido de uma baixa já estornada: 409 também, porque não está paga (D83 j).
   */
  private async repetir(tx: Tx, emCurso: BaixasEmCurso, gravada: MovimentacaoGravada): Promise<Resposta> {
    const { pedido } = emCurso;
    const { fachada, vinculos, comprovantes } = this.deps;
    fachada.recusas.exigirNenhuma(ausentes(emCurso));
    await vinculos.exigirDoProprio(tx, pedido.ator, PERMISSOES);
    const descricaoPadrao = fachada.descricaoPadrao(emCurso);
    const movimentacao = baixaRepetida(gravada, { pedido, descricaoPadrao });
    const mesma =
      movimentacao !== null &&
      (await this.parcelasSaoDosTitulos(tx, pedido)) &&
      (await comprovantes.mesmoDaBaixa(tx, pedido, movimentacao.id));
    if (!mesma) throw new ErroConflito('idempotencia_conflito');
    exigirNaoEstornada(movimentacao);
    const relido = await fachada.reler(tx, emCurso);
    const cadastrosAlterados = await this.cadastrosAlterados(tx, emCurso);
    return fachada.paraDto({ movimentacao, cadastrosAlterados }, relido);
  }

  private async parcelasSaoDosTitulos(tx: Tx, pedido: PedidoDeBaixas): Promise<boolean> {
    const { organizacaoId } = pedido.ator;
    const ids = parcelasDoPedido(pedido).map(({ parcelaId }) => parcelaId);
    const donos = await this.deps.titulos.titulosDasParcelas(tx, { organizacaoId, ids });
    return pedido.titulos.every(({ tituloId, parcelas }) =>
      parcelas.every(({ parcelaId }) => donos.get(parcelaId) === tituloId),
    );
  }

  private async cadastrosAlterados(
    tx: Tx,
    { pedido, travados }: BaixasEmCurso,
  ): Promise<ReadonlySet<string>> {
    return this.deps.titulos.cadastrosAlterados(tx, pedido.ator.organizacaoId, [...travados.values()]);
  }

  private async baixar(tx: Tx, emCurso: BaixasEmCurso, chaveIdempotencia: string): Promise<Resposta> {
    const { pedido } = emCurso;
    const { conferencia, gravacao, fachada, livro } = this.deps;
    const conferidas = await conferencia.conferir(tx, emCurso);
    const pendentes = await this.travarOResto(tx, pedido, conferidas);
    const cadastrosAlterados = await this.cadastrosAlterados(tx, emCurso);
    const descricao = pedido.descricao ?? fachada.descricaoPadrao(emCurso);
    const comum = { pedido, chaveIdempotencia, descricao, pendentes, cadastrosAlterados };
    const gravadas: BaixasGravadas = await gravacao.gravar(tx, { ...conferidas, ...comum });
    const relido = await fachada.reler(tx, emCurso);
    await livro.conferirFechamento(tx);
    return fachada.paraDto(gravadas, relido);
  }

  /** Comprovante → limite → pedidos de excesso → vínculo; só então a recusa do limite. */
  private async travarOResto(
    tx: Tx,
    pedido: PedidoDeBaixas,
    { titulos }: BaixasConferidas,
  ): Promise<readonly SolicitacaoTravada[]> {
    const { comprovantes, limite, vinculos, fachada } = this.deps;
    const { organizacaoId } = pedido.ator;
    await comprovantes.conferir(tx, pedido);
    const limites = await limite.preparar(tx, { organizacaoId, titulos });
    const pendentes = await this.travarPedidosAEncerrar(tx, organizacaoId, titulos);
    await vinculos.exigirDoProprio(tx, pedido.ator, PERMISSOES);
    fachada.recusas.exigirNenhuma(acimaDoLimite(titulos, limites));
    return pendentes;
  }

  /** Só a baixa que liquida a parcela encerra o pedido pendente dela (D74 e); a parcial o mantém (D77 f). */
  private async travarPedidosAEncerrar(
    tx: Tx,
    organizacaoId: string,
    titulos: readonly TituloConferido[],
  ): Promise<readonly SolicitacaoTravada[]> {
    const baixas = titulos.flatMap((conferido) => conferido.baixas);
    const liquidadas = baixas.filter(({ baixa }) => baixa.situacao === 'liquidada');
    const parcelaIds = liquidadas.map(({ parcela }) => parcela.id);
    if (parcelaIds.length === 0) return [];
    return this.deps.excessos.travarPendentes(tx, { organizacaoId, parcelaIds });
  }
}
