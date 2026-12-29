import { ClassificadorDeLinhas } from '../../../domain/extratos/classificador-de-linhas.js';
import type { ContextoDaLeitura, ExtratoLido } from '../../../domain/extratos/leitor-de-extrato.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ContasParaExtratoService } from '../../contas-financeiras/services/contas-para-extrato.service.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { PedidoDeProcessamento } from '../eventos/eventos-da-importacao.js';
import type { ExtratoLinhasRepository } from '../repositories/extrato-linhas.repository.js';
import type { ImportacaoLinhasRepository } from '../repositories/importacao-linhas.repository.js';
import type { ImportacaoALer, ImportacoesRepository } from '../repositories/importacoes.repository.js';
import { linhasDaPrevia } from '../repositories/linha-da-previa.js';
import type { ArquivoBaixado, FalhaDaLeitura, LeituraDoArquivo } from './leitura-do-arquivo.js';
import { semConteudoNoErro } from './sem-conteudo-no-erro.js';
import type { TransicoesDoSistema } from './transicoes-do-sistema.js';

/** Folga para 10.000 lançamentos num banco ocupado; medido, o job inteiro leva pouco mais de 2 s. */
const DURACAO_MAXIMA_MS = 60_000;

export interface DependenciasDoProcessamento {
  readonly banco: Banco;
  readonly importacoes: ImportacoesRepository;
  readonly linhas: ImportacaoLinhasRepository;
  readonly extrato: ExtratoLinhasRepository;
  readonly contas: ContasParaExtratoService;
  readonly fuso: FusoDaEmpresaRepository;
  readonly leitura: LeituraDoArquivo;
  readonly transicoes: TransicoesDoSistema;
  readonly agora: () => Date;
}

interface Preparada {
  readonly importacao: ImportacaoALer;
  readonly contexto: ContextoDaLeitura;
}

interface Leitura extends Preparada {
  readonly arquivo: ArquivoBaixado;
  readonly resultado: ExtratoLido | FalhaDaLeitura;
}

/** O que da conta muda a leitura; trocar o nome dela, não. */
function mesmaConta(uma: ContextoDaLeitura, outra: ContextoDaLeitura): boolean {
  return (
    uma.corte.igual(outra.corte) &&
    uma.conta.tipo === outra.conta.tipo &&
    uma.conta.agencia === outra.conta.agencia &&
    uma.conta.numero === outra.conta.numero
  );
}

/**
 * Do arquivo enviado à prévia (S7.3b). Pode rodar mais de uma vez: só grava com a importação ainda
 * `processando`, e tudo numa transação. A que foi descartada ou venceu no meio não volta.
 */
export class ProcessamentoDeExtratosService {
  constructor(private readonly deps: DependenciasDoProcessamento) {}

  /** Baixar e ler ficam fora da transação: nada fica travado esperando a rede. */
  async processar(pedido: PedidoDeProcessamento): Promise<void> {
    const preparada = await this.deps.banco.comTenant(pedido, async (tx) => this.preparar(tx, pedido));
    if (preparada === null) return;
    const arquivo = await this.deps.leitura.baixar(pedido, preparada.importacao);
    const leitura = { ...preparada, arquivo, resultado: arquivo.ler(preparada.contexto) };
    await semConteudoNoErro(async () =>
      this.deps.banco.comTenant(pedido, async (tx) => this.gravar(tx, pedido, leitura), {
        timeoutMs: DURACAO_MAXIMA_MS,
      }),
    );
  }

  private async preparar(tx: Tx, pedido: PedidoDeProcessamento): Promise<Preparada | null> {
    const { importacaoId: id, organizacaoId } = pedido;
    const importacao = await this.deps.importacoes.obterParaLer(tx, { id, organizacaoId });
    if (importacao?.status !== 'processando') return null;
    const { escolhida, abertura } = await this.deps.contas.obter(tx, {
      id: importacao.contaId,
      organizacaoId,
    });
    const fuso = await this.deps.fuso.ler(tx, organizacaoId);
    const hoje = DataDeNegocio.hoje(this.deps.agora(), fuso);
    return { importacao, contexto: { hoje, corte: abertura.corte, conta: escolhida } };
  }

  /** Com a conta travada: ninguém mais mexe nas importações nem no extrato dela até o COMMIT. */
  private async gravar(tx: Tx, pedido: PedidoDeProcessamento, leitura: Leitura): Promise<void> {
    const { importacaoId: id, organizacaoId } = pedido;
    const { contaId } = leitura.importacao;
    const { escolhida, abertura } = await this.deps.contas.travar(tx, { id: contaId, organizacaoId });
    const atual = await this.deps.importacoes.obterParaLer(tx, { id, organizacaoId });
    if (atual?.status !== 'processando') return;
    const contexto = { ...leitura.contexto, corte: abertura.corte, conta: escolhida };
    const { arquivo, resultado: lido } = leitura;
    const resultado = mesmaConta(contexto, leitura.contexto) ? lido : arquivo.ler(contexto);
    if (resultado.tipo === 'recusado') {
      await this.deps.transicoes.falhar(tx, { id, organizacaoId }, resultado);
      return;
    }
    await this.gravarPrevia(tx, { id, organizacaoId, contaId }, resultado);
  }

  private async gravarPrevia(
    tx: Tx,
    { id, organizacaoId, contaId }: { id: string; organizacaoId: string; contaId: string },
    extrato: ExtratoLido,
  ): Promise<void> {
    const { lancamentos } = extrato;
    const conta = { organizacaoId, contaId };
    const gravadas = await this.deps.extrato.gravadasDoArquivo(tx, conta, lancamentos);
    const classificadas = ClassificadorDeLinhas.classificar({ contaId, lancamentos, gravadas });
    const importacao = { id, organizacaoId };
    await this.deps.linhas.gravar(tx, importacao, linhasDaPrevia(classificadas, extrato));
    await this.deps.transicoes.concluir(tx, importacao, { extrato, classificadas });
  }
}
