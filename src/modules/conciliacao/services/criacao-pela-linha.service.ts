import { avulsaDaLinha } from '../../../domain/conciliacao/avulsa-da-linha.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { chaveDerivada } from '../../../infra/idempotencia/chave-derivada.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type {
  LancamentoDeAvulsaService,
  PedidoDeLancamento,
} from '../../avulsas/services/lancamento-de-avulsa.service.js';
import type { LinhaDoExtrato } from '../../extratos/services/linhas-pendentes.service.js';
import type { CriacaoPelaLinhaMapper, CriadaPelaLinhaDto } from '../mappers/criacao-pela-linha.mapper.js';
import type { ConciliacoesRepository } from '../repositories/conciliacoes.repository.js';
import type { EntradaCriarPelaLinha } from '../validators/criar-pela-linha.validator.js';
import type { LigacaoDaConciliacao } from './ligacao-da-conciliacao.js';
import type { LinhaALancarService } from './linha-a-lancar.service.js';
import type { TransacaoDaCriacao } from './transacao-da-criacao.js';

export interface DependenciasDaCriacaoPelaLinha {
  readonly transacao: Pick<TransacaoDaCriacao, 'executar'>;
  readonly linhas: Pick<LinhaALancarService, 'exigirLivre'>;
  readonly lancamento: Pick<LancamentoDeAvulsaService, 'conferir' | 'gravar'>;
  readonly ligacao: Pick<LigacaoDaConciliacao, 'ligar'>;
  readonly conciliacoes: Pick<ConciliacoesRepository, 'conferir'>;
  readonly mapper: CriacaoPelaLinhaMapper;
}

export interface PedidoPelaLinha {
  readonly ator: Ator;
  readonly linhaId: string;
  readonly entrada: EntradaCriarPelaLinha;
  /** A `Idempotency-Key` do cliente; o livro grava a derivada. */
  readonly chave: string;
  readonly origem: OrigemRequisicao;
}

/** O `operationId` da rota: entra na chave do livro, então mudar faz uma repetição lançar de novo. */
const OPERACAO = 'extratos.criarMovimentacao';
const PERNA = 'lancamento';

/** O que o pedido diz sozinho; os dados do dinheiro vêm da linha. */
type SemDados = Omit<PedidoDeLancamento, 'dados'>;

interface ACriar {
  readonly lancamento: PedidoDeLancamento;
  readonly linha: LinhaDoExtrato;
}

function semDadosDe({ ator, linhaId, entrada, chave, origem }: PedidoPelaLinha): SemDados {
  const { usuarioId } = ator.noBanco();
  const { descricao, categoriaId, centroDeCustoId } = entrada;
  return {
    ator,
    detalhes: { descricao, categoriaId, centroDeCustoId },
    justificativa: entrada.tipo === 'ajuste_saldo' ? exigirJustificativa(entrada.justificativa) : null,
    chaveIdempotencia: chaveDerivada({ usuarioId, operacao: OPERACAO, chave, perna: PERNA }),
    origem,
    extratoLinhaId: linhaId,
    exigeTambem: ['conciliacao.operar'],
  };
}

/**
 * Tarifa, rendimento ou ajuste criado da linha do extrato e já conciliado com ela (S7.7b; RN-20, D90, D99), tudo
 * ou nada. A linha é lida sem trava, porque conta, data e valor dela não mudam → categoria, centro, conta, regras
 * e acesso → a linha outra vez, agora com a conta travada → livro → conciliação → as conferências do COMMIT, uma
 * vez só, no fim.
 */
export class CriacaoPelaLinhaService {
  constructor(private readonly deps: DependenciasDaCriacaoPelaLinha) {}

  async criar(pedido: PedidoPelaLinha): Promise<CriadaPelaLinhaDto> {
    const semDados = semDadosDe(pedido);
    const chave = { organizacaoId: pedido.ator.organizacaoId, id: pedido.linhaId };
    return this.deps.transacao.executar(pedido, async (tx, hoje) => {
      const linha = await this.deps.linhas.exigirLivre(tx, chave);
      const lancamento = { ...semDados, dados: avulsaDaLinha(pedido.entrada.tipo, linha) };
      return this.gravar(tx, { lancamento, linha }, hoje);
    });
  }

  private async gravar(
    tx: Tx,
    { lancamento, linha }: ACriar,
    hoje: DataDeNegocio,
  ): Promise<CriadaPelaLinhaDto> {
    const { linhas, lancamento: lancamentos, ligacao, conciliacoes, mapper } = this.deps;
    const { ator, origem } = lancamento;
    const { id: linhaId, contaId } = linha;
    const avulsa = await lancamentos.conferir(tx, lancamento, hoje);
    await linhas.exigirLivre(tx, { organizacaoId: ator.organizacaoId, id: linhaId });
    const movimentacao = await lancamentos.gravar(tx, lancamento, avulsa);
    const entrada = { contaId, linhaIds: [linhaId], movimentacaoIds: [movimentacao.id] };
    const conciliacao = await ligacao.ligar(tx, { ator, entrada, origem });
    await conciliacoes.conferir(tx);
    return mapper.paraDto(movimentacao, conciliacao);
  }
}
