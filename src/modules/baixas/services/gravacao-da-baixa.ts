import { somarValores } from '../../../domain/valores/somar-valores.js';
import type { Auditor, RegistroDeAuditoria } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import type {
  PedidosDeExcessoService,
  SolicitacaoTravada,
} from '../../aprovacoes/services/pedidos-de-excesso.service.js';
import type { LivroDaBaixaService } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { TituloSobBaixaService } from '../../titulos/services/titulo-sob-baixa.service.js';
import type { ComprovanteDoPedido } from './comprovante-do-pedido.js';
import type { BaixasConferidas } from './conferencia-da-baixa.js';
import type { BaixasGravadas } from './fachada-da-baixa.js';
import type { PedidoDeBaixas } from './pedido-de-baixas.js';
import { retratoDaBaixa } from './retrato-da-baixa.js';

export interface DependenciasDaGravacao {
  readonly titulos: Pick<TituloSobBaixaService, 'aplicar'>;
  readonly livro: Pick<LivroDaBaixaService, 'lancar'>;
  readonly comprovantes: Pick<ComprovanteDoPedido, 'gravar'>;
  readonly excessos: Pick<PedidosDeExcessoService, 'encerrar'>;
  readonly auditor: Pick<Auditor, 'registrarLote'>;
}

/** Tudo conferido, dentro do limite e com todas as travas: só falta gravar. */
export interface BaixasAGravar extends BaixasConferidas, Pick<BaixasGravadas, 'cadastrosAlterados'> {
  readonly pedido: PedidoDeBaixas;
  readonly chaveIdempotencia: string;
  readonly descricao: string;
  /** Os pedidos de excesso das parcelas que estas baixas liquidam. */
  readonly pendentes: readonly SolicitacaoTravada[];
}

type Movimentacao = BaixasGravadas['movimentacao'];

/** A ação da auditoria por tipo de título (docs/02 §9). */
const ACAO = { pagar: 'baixa.pagar', receber: 'baixa.receber' } as const;
const ENTIDADE = 'baixa';

/** A escrita da baixa, de uma ou várias parcelas numa movimentação só (RN-01, RN-13, RN-18). */
export class GravacaoDaBaixa {
  constructor(private readonly deps: DependenciasDaGravacao) {}

  /** Livro → comprovante → parcelas e título, um título por vez → auditoria → pedidos de excesso. */
  async gravar(tx: Tx, aGravar: BaixasAGravar): Promise<BaixasGravadas> {
    const { pedido, titulos, pendentes, cadastrosAlterados } = aGravar;
    const { ator, origem } = pedido;
    const movimentacao = await this.lancar(tx, aGravar);
    await this.deps.comprovantes.gravar(tx, pedido, movimentacao.id);
    for (const { titulo, parcelas, baixas } of titulos) {
      await this.deps.titulos.aplicar(tx, { ator, origem, titulo, parcelas, baixas });
    }
    await this.deps.auditor.registrarLote(tx, GravacaoDaBaixa.registros(aGravar, movimentacao));
    if (pendentes.length > 0) {
      await this.deps.excessos.encerrar(tx, { pendentes, ator, requisicao: origem });
    }
    return { movimentacao, cadastrosAlterados };
  }

  private async lancar(tx: Tx, aGravar: BaixasAGravar): Promise<Movimentacao> {
    const { pedido, tipo, pessoaId, titulos, classificacoes, chaveIdempotencia, descricao } = aGravar;
    const { ator, contaId, dataEfetiva } = pedido;
    const baixas = titulos.flatMap((conferido) => conferido.baixas);
    const alocacoes = baixas.map(({ parcela, baixa }) => ({ parcelaId: parcela.id, ...baixa.alocacao }));
    const valor = somarValores(baixas.map(({ baixa }) => baixa.valorPago));
    const lancada = { contaId, dataEfetiva, valor, descricao, alocacoes };
    const id = await this.deps.livro.lancar(tx, {
      ...lancada,
      organizacaoId: ator.organizacaoId,
      tipo,
      pessoaId,
      classificacoes,
      chaveIdempotencia,
      criadoPor: ator.noBanco().usuarioId,
    });
    return { id, ...lancada };
  }

  /** Um por parcela, na ordem do corpo, todos com o id da movimentação (D82 j). */
  private static registros(
    { pedido, tipo, titulos, cadastrosAlterados }: BaixasAGravar,
    { id, valor, alocacoes }: Movimentacao,
  ): RegistroDeAuditoria[] {
    const { ator, origem } = pedido;
    const daMovimentacao = { pedido, valor, quantidadeDeParcelas: alocacoes.length };
    const auditadas = titulos.flatMap(({ titulo, baixas }) => {
      const cadastroAlterado = cadastrosAlterados.has(titulo.id);
      return baixas.map((baixa) => ({ ...baixa, titulo, cadastroAlterado }));
    });
    return auditadas.map((auditada) => ({
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: ACAO[tipo],
      entidadeTipo: ENTIDADE,
      entidadeId: id,
      depois: retratoDaBaixa(daMovimentacao, auditada),
      origem,
    }));
  }
}
