import { Estorno } from '../../../domain/baixas/estorno.js';
import type { Movimentacao } from '../../../domain/baixas/movimentacao.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { ContasParaLancamentoService } from '../../contas-financeiras/services/contas-para-lancamento.service.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type {
  LivroDaBaixaService,
  MovimentacaoGravada,
} from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { MovimentacoesConciliadasService } from '../../movimentacoes/services/movimentacoes-conciliadas.service.js';
import type {
  TituloParaBaixa,
  TituloSobBaixaService,
} from '../../titulos/services/titulo-sob-baixa.service.js';
import type { EstornoDto, EstornoGravado, EstornoMapper } from '../mappers/estorno.mapper.js';
import { chaveDoEstorno, exigirMesmoEstorno } from './chave-do-estorno.js';
import type { EstornoIniciado, EstornoPorTipo, PedidoDeEstorno } from './estorno-por-tipo.js';
import type { GravacaoDoEstorno } from './gravacao-do-estorno.js';
import type { ParcelaAEstornar } from './retrato-do-estorno.js';

export interface DependenciasDoEstornoDeBaixa {
  readonly livro: Pick<LivroDaBaixaService, 'buscarPorId' | 'buscarPorChave' | 'conferirFechamento'>;
  readonly titulos: Pick<
    TituloSobBaixaService,
    | 'titulosDasParcelas'
    | 'travarVarios'
    | 'travarParcelas'
    | 'lerVarios'
    | 'situacoesDasParcelas'
    | 'cadastrosAlterados'
  >;
  readonly contas: Pick<ContasParaLancamentoService, 'travar'>;
  readonly conciliadas: Pick<MovimentacoesConciliadasService, 'exigirNenhuma'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
  readonly gravacao: Pick<GravacaoDoEstorno, 'gravar'>;
  readonly mapper: EstornoMapper;
}

/** O pedido com os títulos da original travados. */
interface EstornoEmCurso extends EstornoIniciado {
  readonly titulos: readonly TituloParaBaixa[];
}

interface EstornoConferido {
  readonly inversa: Movimentacao;
  readonly parcelas: readonly ParcelaAEstornar[];
}

/** As da rota, relidas com o vínculo travado (D83 f). */
const PERMISSOES = ['baixas.estornar', 'titulos.ver'] as const;

function inversaDe(
  original: MovimentacaoGravada,
  datas: { readonly data: DataDeNegocio; readonly hoje: DataDeNegocio },
): Movimentacao {
  const [inversa] = Estorno.de([original], datas).movimentacoes;
  if (inversa === undefined) throw new Error('Estorno sem movimentação.');
  return inversa;
}

const parcelasDe = ({ alocacoes }: MovimentacaoGravada): string[] =>
  alocacoes.map(({ parcelaId }) => parcelaId);

/**
 * O estorno de uma baixa, sempre a movimentação inteira, com todos os títulos dela (S6.7; RN-04, D83). Um
 * comando por nível de trava: títulos → chave do livro, antes de `estorno_existente` → original relida,
 * porque só com os títulos travados `estornoId` é definitivo → parcelas → conta → a conciliada é recusada
 * (D83 k) → o próprio vínculo, a última trava (403) → `GravacaoDoEstorno` → releitura →
 * conferências antecipadas. Não confere limite, comprovante nem cadastro: o estorno registra o que já ocorreu,
 * e a conta pode ficar negativa (D83 c, g). Recebe também o estorno e o intragrupo, só para `Estorno.de`
 * recusá-los com o código deles.
 */
export class EstornoDeBaixa implements EstornoPorTipo {
  constructor(private readonly deps: DependenciasDoEstornoDeBaixa) {}

  async estornar(tx: Tx, iniciado: EstornoIniciado): Promise<EstornoDto> {
    const { pedido } = iniciado;
    const { ator } = pedido;
    const { livro, vinculos } = this.deps;
    const chaveIdempotencia = chaveDoEstorno(pedido);
    const emCurso = { ...iniciado, titulos: await this.travarTitulos(tx, iniciado) };
    const chave = { organizacaoId: ator.organizacaoId, chaveIdempotencia };
    const gravada = await livro.buscarPorChave(tx, chave);
    if (gravada === null) return this.gravar(tx, emCurso, chaveIdempotencia);
    await vinculos.exigirDoProprio(tx, ator, PERMISSOES);
    return this.responder(tx, emCurso, exigirMesmoEstorno(gravada, pedido));
  }

  /** O livro não muda, nem o título de uma parcela: os títulos achados antes da trava são os definitivos. */
  private async travarTitulos(tx: Tx, { pedido, original }: EstornoIniciado): Promise<TituloParaBaixa[]> {
    const { titulos } = this.deps;
    const { organizacaoId } = pedido.ator;
    const donos = await titulos.titulosDasParcelas(tx, { organizacaoId, ids: parcelasDe(original) });
    return titulos.travarVarios(tx, { organizacaoId, ids: [...new Set(donos.values())] });
  }

  private async relerOriginal(
    tx: Tx,
    { ator, movimentacaoId }: PedidoDeEstorno,
  ): Promise<MovimentacaoGravada> {
    const chave = { organizacaoId: ator.organizacaoId, id: movimentacaoId };
    const original = await this.deps.livro.buscarPorId(tx, chave);
    if (original === null) throw new ErroNaoEncontrado('Movimentação');
    return original;
  }

  private async gravar(tx: Tx, emCurso: EstornoEmCurso, chaveIdempotencia: string): Promise<EstornoDto> {
    const { pedido, original, titulos, justificativa } = emCurso;
    const { ator, origem } = pedido;
    const conferido = await this.conferir(tx, emCurso);
    const comum = { justificativa, chaveIdempotencia, ator, origem, original, titulos };
    const estorno = await this.deps.gravacao.gravar(tx, { ...comum, ...conferido });
    const resposta = await this.responder(tx, emCurso, estorno);
    await this.deps.livro.conferirFechamento(tx);
    return resposta;
  }

  private async conferir(tx: Tx, emCurso: EstornoEmCurso): Promise<EstornoConferido> {
    const { pedido, hoje } = emCurso;
    const { ator, entrada } = pedido;
    const { organizacaoId } = ator;
    const { contas, conciliadas, vinculos } = this.deps;
    const relida = await this.relerOriginal(tx, pedido);
    const { dataEfetiva: data } = entrada;
    const inversa = inversaDe(relida, { data, hoje });
    const parcelas = await this.travarParcelas(tx, emCurso);
    await contas.travar(tx, { organizacaoId, contaId: inversa.contaId, data });
    await conciliadas.exigirNenhuma(tx, { organizacaoId, ids: [relida.id] });
    await vinculos.exigirDoProprio(tx, ator, PERMISSOES);
    return { inversa, parcelas };
  }

  /** Cada parcela que a movimentação pagou, com o principal dela de volta (D70 a). */
  private async travarParcelas(
    tx: Tx,
    { pedido, original, titulos }: EstornoEmCurso,
  ): Promise<ParcelaAEstornar[]> {
    const { organizacaoId } = pedido.ator;
    const ids = titulos.map(({ id }) => id);
    const travadas = await this.deps.titulos.travarParcelas(tx, { organizacaoId, ids });
    const todas = [...travadas].flatMap(([tituloId, parcelas]) =>
      parcelas.map((parcela) => ({ tituloId, parcela })),
    );
    return original.alocacoes.map((alocacao) => {
      const paga = todas.find(({ parcela }) => parcela.id === alocacao.parcelaId);
      if (paga === undefined) throw new Error('Parcela paga que a trava não devolveu.');
      return { ...paga, alocacao, reaberta: Estorno.reabrir(paga.parcela, alocacao.principal) };
    });
  }

  /** O estorno e os títulos de agora, na mesma transação: igual no primeiro pedido e na repetição. */
  private async responder(tx: Tx, emCurso: EstornoEmCurso, estorno: EstornoGravado): Promise<EstornoDto> {
    const { titulos, mapper } = this.deps;
    const { original, pedido } = emCurso;
    const { organizacaoId } = pedido.ator;
    const ids = emCurso.titulos.map(({ id }) => id);
    const lidos = await titulos.lerVarios(tx, { organizacaoId, ids });
    const parcelas = await titulos.situacoesDasParcelas(tx, { organizacaoId, ids: parcelasDe(original) });
    const cadastrosAlterados = await titulos.cadastrosAlterados(tx, organizacaoId, lidos);
    const { alocacoes } = original;
    return mapper.paraDto(estorno, { titulos: lidos, parcelas, alocacoes, cadastrosAlterados });
  }
}
