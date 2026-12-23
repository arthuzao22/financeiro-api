import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco } from '../../../infra/db/banco.js';
import type { Job } from '../../../infra/jobs/job.js';
import type { Logger } from '../../../infra/logger.js';
import type { RastreadorDeErros } from '../../../infra/observabilidade/rastreador-de-erros.js';
import type { LembretesRepository } from '../repositories/lembretes.repository.js';
import type { ConferirNiveis } from './conferir-niveis.js';
import type { PedirLembretes } from './pedir-lembretes.js';

export interface DependenciasDoJobDeLembrete {
  readonly banco: Banco;
  readonly lembretes: Pick<LembretesRepository, 'empresasComPendente'>;
  readonly pedidos: Pick<PedirLembretes, 'aprovadores' | 'daPessoa'>;
  readonly conferencia: Pick<ConferirNiveis, 'pendentes' | 'solicitacao'>;
  readonly logger: Pick<Logger, 'error'>;
  readonly rastreador: Pick<RastreadorDeErros, 'capturar'>;
  readonly agora: () => Date;
}

/** Só ids: vai ao log e ao rastreador. */
type Alvo = Readonly<Record<string, string>>;

/** O trabalho de uma empresa, item a item. */
interface Lote<T> {
  readonly listar: () => Promise<readonly T[]>;
  readonly alvo: (item: T) => Alvo;
  readonly fazer: (item: T) => Promise<void>;
}

/** Espera antes de refazer: uma queda curta do banco não custa o resumo do dia. */
const RETENTATIVA = { tentativas: 2, intervaloSegundos: 300 } as const;

/**
 * Job `aprovacoes.lembrar` (S5.6e, D66 b e m), às 08h de Brasília, todos os dias: pede o resumo de quem tem o
 * que decidir e depois confere os níveis sem quem aprove. Uma falha não impede as outras empresas,
 * pessoas nem solicitações; no fim, o job falha e o pg-boss refaz: pedido e aviso repetidos caem na mesma chave.
 */
export class LembrarAprovacoes implements Job {
  readonly nome = 'aprovacoes.lembrar';
  readonly agenda = '0 8 * * *';
  readonly retentativa = RETENTATIVA;

  constructor(private readonly deps: DependenciasDoJobDeLembrete) {}

  async executar(): Promise<void> {
    const { banco, lembretes, agora } = this.deps;
    const data = DataDeNegocio.hoje(agora()).paraTexto();
    const empresas = await banco.comSistema(async (tx) => lembretes.empresasComPendente(tx));
    let falhas = 0;
    for (const organizacaoId of empresas) falhas += await this.pedir(organizacaoId, data);
    for (const organizacaoId of empresas) falhas += await this.conferir(organizacaoId);
    if (falhas > 0) throw new Error(`${this.nome}: ${String(falhas)} falha(s); o resto foi feito`);
  }

  private async pedir(organizacaoId: string, data: string): Promise<number> {
    const { pedidos } = this.deps;
    return this.cada(organizacaoId, {
      listar: async () => pedidos.aprovadores(organizacaoId),
      alvo: ({ usuarioId }) => ({ usuarioId }),
      fazer: async (leitor) => pedidos.daPessoa({ organizacaoId, leitor }, data),
    });
  }

  private async conferir(organizacaoId: string): Promise<number> {
    const { conferencia } = this.deps;
    return this.cada(organizacaoId, {
      listar: async () => conferencia.pendentes(organizacaoId),
      alvo: ({ id }) => ({ solicitacaoId: id }),
      fazer: async (chave) => conferencia.solicitacao(chave),
    });
  }

  /** Quantas falhas; a lista que não pôde ser lida conta uma. */
  private async cada<T>(organizacaoId: string, { listar, alvo, fazer }: Lote<T>): Promise<number> {
    let itens: readonly T[] = [];
    let falhas = await this.tentar({ organizacaoId }, async () => {
      itens = await listar();
    });
    for (const item of itens) {
      falhas += await this.tentar({ organizacaoId, ...alvo(item) }, async () => fazer(item));
    }
    return falhas;
  }

  /** Quantas falhas: 0 ou 1. */
  private async tentar(alvo: Alvo, acao: () => Promise<void>): Promise<number> {
    try {
      await acao();
      return 0;
    } catch (erro) {
      this.deps.logger.error({ err: erro, job: this.nome, ...alvo }, 'falha no lembrete de aprovações');
      this.deps.rastreador.capturar(erro, { job: this.nome, ...alvo });
      return 1;
    }
  }
}
