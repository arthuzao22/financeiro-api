import { exigirDentroDoLimite } from '../../../domain/baixas/limite-de-encargos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { chaveDerivada } from '../../../infra/idempotencia/chave-derivada.js';
import type { Logger } from '../../../infra/logger.js';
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
import type { ComprovanteDaBaixaService } from '../../titulos/services/comprovante-da-baixa.service.js';
import type { TituloSobBaixaService } from '../../titulos/services/titulo-sob-baixa.service.js';
import type { BaixaMapper, BaixaRegistradaDto } from '../mappers/baixa.mapper.js';
import { baixaRepetida } from './baixa-repetida.js';
import type { BaixaAConferir, BaixaConferida, ConferenciaDaBaixa } from './conferencia-da-baixa.js';
import type { LimiteDaBaixaService } from './limite-da-baixa.service.js';
import type { PedidoDeBaixa } from './pedido-de-baixa.js';
import { traduzindoRecusasDoLivro } from './recusas-do-livro.js';
import { retratoDaBaixa, type BaixaAGravar } from './retrato-da-baixa.js';

/** O fuso (IANA) da empresa, para o "hoje". */
export interface LeitorDoFuso {
  ler(tx: Tx, organizacaoId: string): Promise<string>;
}

export interface DependenciasDoRegistroDeBaixa {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly titulos: Pick<TituloSobBaixaService, 'travar' | 'cadastroAlterado' | 'aplicar' | 'reler'>;
  readonly livro: Pick<LivroDaBaixaService, 'buscarPorChave' | 'lancar' | 'conferirFechamento'>;
  readonly conferencia: Pick<ConferenciaDaBaixa, 'conferir'>;
  readonly comprovantes: Pick<ComprovanteDaBaixaService, 'conferir' | 'gravar' | 'jaLigado'>;
  readonly limite: Pick<LimiteDaBaixaService, 'preparar'>;
  readonly excessos: Pick<PedidosDeExcessoService, 'travarPendentes' | 'encerrar'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
  readonly fuso: LeitorDoFuso;
  readonly auditor: Pick<Auditor, 'registrar'>;
  readonly mapper: BaixaMapper;
  readonly logger: Pick<Logger, 'warn'>;
  readonly agora: () => Date;
}

/** O `operationId` da rota: entra na chave do livro, então mudar faz uma repetição baixar de novo. */
const OPERACAO = 'baixas.registrar';
/** As da rota, relidas com o vínculo travado: quem perdeu uma enquanto esperava não baixa. */
const PERMISSOES = ['baixas.registrar', 'titulos.ver'] as const;
/** A baixa grava uma movimentação só. */
const PERNA = 'baixa';
/** A ação da auditoria por tipo de título (docs/02 §9). */
const ACAO = { pagar: 'baixa.pagar', receber: 'baixa.receber' } as const;
const ENTIDADE = 'baixa';

/** A chave do livro de um pedido (docs/02 §7). */
export function chaveDoLivro({ ator, chave }: Pick<PedidoDeBaixa, 'ator' | 'chave'>): string {
  return chaveDerivada({ usuarioId: ator.noBanco().usuarioId, operacao: OPERACAO, chave, perna: PERNA });
}

const tituloDo = ({ ator, tituloId }: PedidoDeBaixa): { organizacaoId: string; id: string } => ({
  organizacaoId: ator.organizacaoId,
  id: tituloId,
});

/**
 * Pagar ou receber uma parcela (`POST /titulos/:id/baixas`, S6.4b e S6.5; RN-01, RN-04, RN-09, RN-13, RN-18,
 * D69, D70, D74 e, D74 i, D75, D78, D80). O limite de multa e juros só vale ao pagar. Uma transação
 * `comTenant`: título travado (404) → chave do livro, antes da versão → `ConferenciaDaBaixa` → arquivo do
 * comprovante, antes do limite para ninguém pedir aprovação de um pagamento que cairia por ele →
 * `LimiteDaBaixaService`, que só trava e lê → se liquida a parcela, o pedido de excesso pendente dela → o
 * próprio vínculo, a última trava (403) → recusa do limite → aviso de cadastro alterado (D79) → livro →
 * comprovante → parcela → título → auditoria → encerra o pedido → conferências antecipadas.
 */
export class RegistroDeBaixaService {
  constructor(private readonly deps: DependenciasDoRegistroDeBaixa) {}

  async registrar(pedido: PedidoDeBaixa): Promise<BaixaRegistradaDto> {
    const { ator, tituloId } = pedido;
    const { banco, fuso, agora, titulos, livro, logger } = this.deps;
    const { organizacaoId } = ator;
    return traduzindoRecusasDoLivro({ logger, tituloId }, async () =>
      banco.comTenant(ator.noBanco(), async (tx) => {
        const hoje = DataDeNegocio.hoje(agora(), await fuso.ler(tx, organizacaoId));
        const titulo = await titulos.travar(tx, { organizacaoId, id: tituloId });
        const chaveIdempotencia = chaveDoLivro(pedido);
        const gravada = await livro.buscarPorChave(tx, { organizacaoId, chaveIdempotencia });
        const emCurso = { pedido, titulo, hoje };
        return gravada === null ? this.baixar(tx, emCurso) : this.repetir(tx, emCurso, gravada);
      }),
    );
  }

  /**
   * A chave já baixou. Mesmo pedido: a baixa gravada e o título de agora, sem gravar nem auditar. Outro conteúdo,
   * comprovante que nunca foi ligado a ela ou a mesma parcela na URL de outro título: 409, nunca sucesso.
   */
  private async repetir(
    tx: Tx,
    { pedido, titulo: travado, hoje }: BaixaAConferir,
    gravada: MovimentacaoGravada,
  ): Promise<BaixaRegistradaDto> {
    const { ator, entrada, tituloId: id } = pedido;
    await this.deps.vinculos.exigirDoProprio(tx, ator, PERMISSOES);
    const baixa = baixaRepetida(gravada, { entrada, descricaoDoTitulo: travado.descricao });
    const titulo = await this.deps.titulos.reler(tx, { id, ator, hoje });
    if (baixa === null || !titulo.parcelas.some((parcela) => parcela.id === baixa.parcelaId)) {
      throw new ErroConflito('idempotencia_conflito');
    }
    if (!(await this.mesmoComprovante(tx, pedido, baixa.id))) throw new ErroConflito('idempotencia_conflito');
    const cadastroAlterado = await this.deps.titulos.cadastroAlterado(tx, ator.organizacaoId, travado);
    return this.deps.mapper.paraDto(baixa, titulo, cadastroAlterado);
  }

  /** Sem arquivo no pedido não compara: o comprovante pode ter sido anexado depois. */
  private async mesmoComprovante(tx: Tx, pedido: PedidoDeBaixa, movimentacaoId: string): Promise<boolean> {
    const { comprovanteArquivoId: arquivoId } = pedido.entrada;
    if (arquivoId === undefined) return true;
    return this.deps.comprovantes.jaLigado(tx, { chave: tituloDo(pedido), movimentacaoId, arquivoId });
  }

  private async baixar(tx: Tx, aConferir: BaixaAConferir): Promise<BaixaRegistradaDto> {
    const conferida = await this.deps.conferencia.conferir(tx, aConferir);
    await this.conferirComprovante(tx, aConferir.pedido);
    const { limite, anteriores } = await this.deps.limite.preparar(tx, conferida);
    const pendentes = await this.travarPedidosAEncerrar(tx, conferida);
    await this.deps.vinculos.exigirDoProprio(tx, aConferir.pedido.ator, PERMISSOES);
    const { pedido, hoje, titulo, parcela, baixa } = conferida;
    exigirDentroDoLimite(limite.conferir(anteriores, { ...baixa.alocacao, data: baixa.data }));
    const { ator, entrada } = pedido;
    const cadastroAlterado = await this.deps.titulos.cadastroAlterado(tx, ator.organizacaoId, titulo);
    const id = await this.gravar(tx, { ...conferida, cadastroAlterado }, pendentes);
    const relido = await this.deps.titulos.reler(tx, { id: titulo.id, ator, hoje });
    await this.deps.livro.conferirFechamento(tx);
    const { data: dataEfetiva, valorPago, alocacao } = baixa;
    const { contaId } = entrada;
    return this.deps.mapper.paraDto(
      { id, parcelaId: parcela.id, contaId, dataEfetiva, valorPago, alocacao },
      relido,
      cadastroAlterado,
    );
  }

  private async conferirComprovante(tx: Tx, pedido: PedidoDeBaixa): Promise<void> {
    const { comprovanteArquivoId: arquivoId } = pedido.entrada;
    if (arquivoId === undefined) return;
    await this.deps.comprovantes.conferir(tx, { chave: tituloDo(pedido), arquivoId });
  }

  /** Só a baixa que liquida a parcela encerra o pedido pendente dela (D74 e); a parcial o mantém (D77 f). */
  private async travarPedidosAEncerrar(
    tx: Tx,
    { pedido, parcela, baixa }: BaixaConferida,
  ): Promise<readonly SolicitacaoTravada[]> {
    if (baixa.situacao !== 'liquidada') return [];
    const { organizacaoId } = pedido.ator;
    return this.deps.excessos.travarPendentes(tx, { organizacaoId, parcelaIds: [parcela.id] });
  }

  /** Livro → comprovante → parcela → título → auditoria → pedido de excesso. Devolve o id no livro. */
  private async gravar(
    tx: Tx,
    conferida: BaixaAGravar,
    pendentes: readonly SolicitacaoTravada[],
  ): Promise<string> {
    const { pedido, titulo, parcelas } = conferida;
    const { ator, origem } = pedido;
    const id = await this.lancar(tx, conferida);
    await this.anexarComprovante(tx, pedido, id);
    await this.deps.titulos.aplicar(tx, { ator, origem, titulo, parcelas, baixas: [conferida] });
    await this.auditar(tx, id, conferida);
    if (pendentes.length > 0) {
      await this.deps.excessos.encerrar(tx, { pendentes, ator, requisicao: origem });
    }
    return id;
  }

  private async anexarComprovante(tx: Tx, pedido: PedidoDeBaixa, movimentacaoId: string): Promise<void> {
    const { ator, origem, entrada } = pedido;
    const { comprovanteArquivoId: arquivoId } = entrada;
    if (arquivoId === undefined) return;
    const chave = tituloDo(pedido);
    await this.deps.comprovantes.gravar(tx, { ator, origem, chave, movimentacaoId, arquivoId });
  }

  private async lancar(tx: Tx, conferida: BaixaConferida): Promise<string> {
    const { pedido, titulo, parcela, baixa, classificacoes } = conferida;
    const { ator, entrada } = pedido;
    return this.deps.livro.lancar(tx, {
      organizacaoId: ator.organizacaoId,
      contaId: entrada.contaId,
      tipo: titulo.tipo,
      valor: baixa.valorPago,
      dataEfetiva: baixa.data,
      alocacoes: [{ parcelaId: parcela.id, ...baixa.alocacao }],
      classificacoes,
      descricao: entrada.descricao ?? titulo.descricao,
      chaveIdempotencia: chaveDoLivro(pedido),
      criadoPor: ator.noBanco().usuarioId,
    });
  }

  private async auditar(tx: Tx, id: string, conferida: BaixaAGravar): Promise<void> {
    const { ator, origem } = conferida.pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: ACAO[conferida.titulo.tipo],
      entidadeTipo: ENTIDADE,
      entidadeId: id,
      depois: retratoDaBaixa(conferida),
      origem,
    });
  }
}
