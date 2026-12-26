import { Estorno } from '../../../domain/baixas/estorno.js';
import type { Movimentacao, TipoDeMovimentacao } from '../../../domain/baixas/movimentacao.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { chaveDerivada } from '../../../infra/idempotencia/chave-derivada.js';
import type { Logger } from '../../../infra/logger.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type { ContasParaLancamentoService } from '../../contas-financeiras/services/contas-para-lancamento.service.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type {
  LivroDaBaixaService,
  MovimentacaoGravada,
} from '../../movimentacoes/services/livro-da-baixa.service.js';
import type {
  TituloParaBaixa,
  TituloSobBaixaService,
} from '../../titulos/services/titulo-sob-baixa.service.js';
import type { EstornoDto, EstornoGravado, EstornoMapper } from '../mappers/estorno.mapper.js';
import type { EntradaEstornar } from '../validators/estornar.validator.js';
import type { GravacaoDoEstorno } from './gravacao-do-estorno.js';
import type { LeitorDoFuso } from './leitor-do-fuso.js';
import { REPETIDOS_DO_ESTORNO, traduzindoRecusasDoLivro } from './recusas-do-livro.js';
import type { ParcelaAEstornar } from './retrato-do-estorno.js';

export interface DependenciasDosEstornos {
  readonly banco: Pick<Banco, 'comTenant'>;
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
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
  readonly gravacao: Pick<GravacaoDoEstorno, 'gravar'>;
  readonly fuso: LeitorDoFuso;
  readonly mapper: EstornoMapper;
  readonly logger: Pick<Logger, 'warn'>;
  readonly agora: () => Date;
}

export interface PedidoDeEstorno {
  readonly ator: Ator;
  readonly movimentacaoId: string;
  readonly entrada: EntradaEstornar;
  /** A `Idempotency-Key` do cliente; o livro grava a derivada. */
  readonly chave: string;
  readonly origem: OrigemRequisicao;
}

/** O pedido com a original lida e os títulos dela travados. */
interface EstornoEmCurso {
  readonly pedido: PedidoDeEstorno;
  readonly original: MovimentacaoGravada;
  readonly titulos: readonly TituloParaBaixa[];
  readonly hoje: DataDeNegocio;
}

interface EstornoConferido {
  readonly inversa: Movimentacao;
  readonly parcelas: readonly ParcelaAEstornar[];
}

/** O `operationId` da rota: entra na chave do livro, então mudar faz uma repetição dar `estorno_existente`. */
export const OPERACAO_DO_ESTORNO = 'movimentacoes.estornar';
const PERNA = 'estorno';
/** Cinquenta títulos não cabem nos 5 s do padrão, como na baixa de várias parcelas (D82 d). */
const DURACAO_MAXIMA_MS = 15_000;
/** As da rota, relidas com o vínculo travado (D83 f). */
const PERMISSOES = ['baixas.estornar', 'titulos.ver'] as const;
/** O estorno passa daqui para ter o código próprio, `estorno_nao_estornavel`; os outros são da S6.8 (D83 h). */
const TIPOS_ACEITOS: ReadonlySet<TipoDeMovimentacao> = new Set(['pagamento', 'recebimento', 'estorno']);

function exigirBaixa({ tipo }: MovimentacaoGravada): void {
  if (!TIPOS_ACEITOS.has(tipo)) throw new ErroRegra('movimentacao_nao_e_baixa', { tipo });
}

function inversaDe(
  original: MovimentacaoGravada,
  datas: { readonly data: DataDeNegocio; readonly hoje: DataDeNegocio },
): Movimentacao {
  const [inversa] = Estorno.de([original], datas).movimentacoes;
  if (inversa === undefined) throw new Error('Estorno sem movimentação.');
  return inversa;
}

/** O estorno que a chave gravou, se é o deste pedido; a justificativa não está no livro (D83 i). */
function exigirMesmoEstorno(
  gravada: MovimentacaoGravada,
  { movimentacaoId, entrada }: PedidoDeEstorno,
): EstornoGravado {
  const mesmo = gravada.estornoDeId === movimentacaoId && gravada.dataEfetiva.igual(entrada.dataEfetiva);
  if (!mesmo) throw new ErroConflito('idempotencia_conflito');
  return { ...gravada, estornoDeId: movimentacaoId };
}

const parcelasDe = ({ alocacoes }: MovimentacaoGravada): string[] =>
  alocacoes.map(({ parcelaId }) => parcelaId);

/**
 * O estorno de uma baixa, sempre a movimentação inteira, com todos os títulos dela (S6.7; RN-04, D83). Uma
 * transação `comTenant`, um comando por nível de trava: original lida sem trava, só para achar os títulos →
 * títulos → chave do livro, antes de `estorno_existente` → original relida, porque só com os títulos travados
 * `estornoId` é definitivo → parcelas → conta → o próprio vínculo, a última trava (403) →
 * `GravacaoDoEstorno` → releitura → conferências antecipadas. Não confere limite, comprovante nem cadastro: o
 * estorno registra o que já ocorreu, e a conta pode ficar negativa (D83 c, g).
 */
export class EstornosService {
  constructor(private readonly deps: DependenciasDosEstornos) {}

  async estornar(pedido: PedidoDeEstorno): Promise<EstornoDto> {
    const { ator, movimentacaoId, entrada } = pedido;
    const { banco, logger } = this.deps;
    const justificativa = exigirJustificativa(entrada.justificativa);
    const traducao = { logger, repetidos: REPETIDOS_DO_ESTORNO, alvo: { movimentacaoId } };
    return traduzindoRecusasDoLivro(traducao, async () =>
      banco.comTenant(ator.noBanco(), async (tx) => this.naTransacao(tx, pedido, justificativa), {
        timeoutMs: DURACAO_MAXIMA_MS,
      }),
    );
  }

  private async naTransacao(tx: Tx, pedido: PedidoDeEstorno, justificativa: string): Promise<EstornoDto> {
    const { ator, chave } = pedido;
    const { livro, vinculos } = this.deps;
    const { organizacaoId } = ator;
    const { usuarioId } = ator.noBanco();
    const partes = { usuarioId, operacao: OPERACAO_DO_ESTORNO, chave, perna: PERNA };
    const chaveIdempotencia = chaveDerivada(partes);
    const emCurso = await this.travar(tx, pedido);
    const gravada = await livro.buscarPorChave(tx, { organizacaoId, chaveIdempotencia });
    if (gravada === null) return this.gravar(tx, emCurso, { justificativa, chaveIdempotencia });
    await vinculos.exigirDoProprio(tx, ator, PERMISSOES);
    return this.responder(tx, emCurso, exigirMesmoEstorno(gravada, pedido));
  }

  /** O livro não muda, nem o título de uma parcela: os títulos achados antes da trava são os definitivos. */
  private async travar(tx: Tx, pedido: PedidoDeEstorno): Promise<EstornoEmCurso> {
    const { fuso, agora, titulos } = this.deps;
    const { organizacaoId } = pedido.ator;
    const hoje = DataDeNegocio.hoje(agora(), await fuso.ler(tx, organizacaoId));
    const original = await this.lerOriginal(tx, pedido);
    const donos = await titulos.titulosDasParcelas(tx, { organizacaoId, ids: parcelasDe(original) });
    const ids = [...new Set(donos.values())];
    return { pedido, original, titulos: await titulos.travarVarios(tx, { organizacaoId, ids }), hoje };
  }

  private async lerOriginal(tx: Tx, { ator, movimentacaoId }: PedidoDeEstorno): Promise<MovimentacaoGravada> {
    const chave = { organizacaoId: ator.organizacaoId, id: movimentacaoId };
    const original = await this.deps.livro.buscarPorId(tx, chave);
    if (original === null) throw new ErroNaoEncontrado('Movimentação');
    return original;
  }

  private async gravar(
    tx: Tx,
    emCurso: EstornoEmCurso,
    comum: { readonly justificativa: string; readonly chaveIdempotencia: string },
  ): Promise<EstornoDto> {
    const { pedido, original, titulos } = emCurso;
    const { ator, origem } = pedido;
    const conferido = await this.conferir(tx, emCurso);
    const aGravar = { ...comum, ...conferido, ator, origem, original, titulos };
    const estorno = await this.deps.gravacao.gravar(tx, aGravar);
    const resposta = await this.responder(tx, emCurso, estorno);
    await this.deps.livro.conferirFechamento(tx);
    return resposta;
  }

  private async conferir(tx: Tx, emCurso: EstornoEmCurso): Promise<EstornoConferido> {
    const { pedido, hoje } = emCurso;
    const { ator, entrada } = pedido;
    const { contas, vinculos } = this.deps;
    exigirBaixa(emCurso.original);
    const relida = await this.lerOriginal(tx, pedido);
    const { dataEfetiva: data } = entrada;
    const inversa = inversaDe(relida, { data, hoje });
    const parcelas = await this.travarParcelas(tx, emCurso);
    await contas.travar(tx, { organizacaoId: ator.organizacaoId, contaId: inversa.contaId, data });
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
