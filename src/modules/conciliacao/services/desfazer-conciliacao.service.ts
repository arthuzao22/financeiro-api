import { maquinaDaConciliacao } from '../../../domain/conciliacao/conciliacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { apararJustificativa } from '../../../shared/validators/justificativa.js';
import type { ContasParaConciliarService } from '../../contas-financeiras/services/contas-para-conciliar.service.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { ModulosDaEmpresaService } from '../../organizacoes/services/modulos-da-empresa.service.js';
import type { ConciliacaoDto, ConciliacaoMapper } from '../mappers/conciliacao.mapper.js';
import type { ChaveDaConciliacao, ConciliacoesRepository } from '../repositories/conciliacoes.repository.js';
import type { EntradaDesfazerConciliacao } from '../validators/desfazer-conciliacao.validator.js';

export interface DependenciasDoDesfazer {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly conciliacoes: Pick<ConciliacoesRepository, 'contaDa' | 'obter' | 'conferir'>;
  readonly contas: Pick<ContasParaConciliarService, 'travar'>;
  readonly modulos: Pick<ModulosDaEmpresaService, 'exigirContratado'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
  readonly executor: Pick<ExecutorDeTransicao, 'executar'>;
  readonly mapper: ConciliacaoMapper;
}

export interface PedidoDeDesfazer {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaDesfazerConciliacao;
  readonly origem: OrigemRequisicao;
}

/** A mesma folga de conciliar: 500 itens por lado num banco ocupado, ou esperar quem está com a conta. */
const DURACAO_MAXIMA_MS = 15_000;

function existente<T>(lida: T | null): T {
  if (lida === null) throw new ErroNaoEncontrado('Conciliação');
  return lida;
}

/**
 * Desliga a conciliação inteira (S7.8b; RN-19): as linhas voltam a pendentes e as movimentações ficam livres.
 * Saldo, livro, parcela, título, DRE e fluxo não mudam. Vale também em conta inativa e sem prazo.
 */
export class DesfazerConciliacaoService {
  constructor(private readonly deps: DependenciasDoDesfazer) {}

  /**
   * A conta da conciliação não muda, então é lida sem trava → a conta travada, antes de tudo da conciliação → o
   * acesso relido (quem o perdeu na espera recebe 403) → a mudança, que o executor audita → a resposta → as
   * conferências do COMMIT, por último.
   */
  async desfazer(pedido: PedidoDeDesfazer): Promise<ConciliacaoDto> {
    const { banco, conciliacoes, mapper } = this.deps;
    const noBanco = pedido.ator.noBanco();
    const chave = { id: pedido.id, organizacaoId: noBanco.organizacaoId };
    const naTransacao = async (tx: Tx): Promise<ConciliacaoDto> => {
      await this.travarConta(tx, chave);
      await this.relerAcesso(tx, pedido.ator);
      await this.mudar(tx, pedido);
      const desfeita = existente(await conciliacoes.obter(tx, chave));
      await conciliacoes.conferir(tx);
      return mapper.paraDto(desfeita, pedido.ator);
    };
    return banco.comTenant(noBanco, naTransacao, { timeoutMs: DURACAO_MAXIMA_MS });
  }

  private async travarConta(tx: Tx, chave: ChaveDaConciliacao): Promise<void> {
    const id = existente(await this.deps.conciliacoes.contaDa(tx, chave));
    await this.deps.contas.travar(tx, { id, organizacaoId: chave.organizacaoId });
  }

  private async relerAcesso(tx: Tx, ator: Ator): Promise<void> {
    await this.deps.modulos.exigirContratado(tx, ator.organizacaoId, 'bancario');
    await this.deps.vinculos.exigirDoProprio(tx, ator, ['conciliacao.desfazer']);
  }

  /** O banco solta os itens e grava `desfeita_em`. */
  private async mudar(tx: Tx, { ator, id, entrada, origem }: PedidoDeDesfazer): Promise<void> {
    const { justificativa } = entrada;
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaConciliacao,
      acao: 'desfazer',
      contexto: null,
      alvo: { tabela: 'conciliacoes', id },
      ator,
      origem: 'painel',
      requisicao: origem,
      ...(justificativa !== undefined && { justificativa }),
      campos: {
        desfeita_por: ator.usuarioId,
        justificativa_desfazer: apararJustificativa(justificativa),
      },
    });
  }
}
