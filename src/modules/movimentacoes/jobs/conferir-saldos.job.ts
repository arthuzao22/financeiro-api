import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Job } from '../../../infra/jobs/job.js';
import type { Logger } from '../../../infra/logger.js';
import type { RastreadorDeErros } from '../../../infra/observabilidade/rastreador-de-erros.js';
import type {
  ConferenciaDeSaldosRepository,
  ContaDivergente,
} from '../repositories/conferencia-de-saldos.repository.js';
import type { AvisoDeDivergencia } from './aviso-de-divergencia.js';

export interface DependenciasDaConferenciaDeSaldos {
  readonly banco: Banco;
  readonly conferencia: Pick<ConferenciaDeSaldosRepository, 'empresasComConta' | 'divergentes'>;
  readonly aviso: Pick<AvisoDeDivergencia, 'gravar'>;
  readonly logger: Pick<Logger, 'error' | 'warn'>;
  readonly rastreador: Pick<RastreadorDeErros, 'capturar' | 'alertar'>;
  readonly agora: () => Date;
}

interface Achado {
  readonly contas: readonly ContaDivergente[];
  readonly alertar: boolean;
}

/** Espera antes de refazer: uma queda curta do banco não custa a conferência do dia. */
const RETENTATIVA = { tentativas: 2, intervaloSegundos: 300 } as const;

/** Por empresa: a soma relê o livro inteiro dela. */
const LIMITE_DA_EMPRESA = { timeoutMs: 30_000 } as const;

/**
 * Job `saldos.conferir` (S6.10, D86), às 03h de Brasília, todos os dias: compara o `saldo_atual` de cada
 * conta com o livro. Só avisa: nunca corrige o saldo nem o livro. Uma empresa com erro não impede as outras;
 * no fim, o job falha e o pg-boss refaz. Divergência não é falha: refazer não a resolve.
 */
export class ConferirSaldos implements Job {
  readonly nome = 'saldos.conferir';
  readonly agenda = '0 3 * * *';
  readonly retentativa = RETENTATIVA;

  constructor(private readonly deps: DependenciasDaConferenciaDeSaldos) {}

  async executar(): Promise<void> {
    const { banco, conferencia, agora } = this.deps;
    const hoje = DataDeNegocio.hoje(agora());
    const empresas = await banco.comSistema(async (tx) => conferencia.empresasComConta(tx));
    let falhas = 0;
    for (const organizacaoId of empresas) falhas += await this.tentar(organizacaoId, hoje);
    if (falhas > 0) throw new Error(`${this.nome}: ${String(falhas)} falha(s); o resto foi feito`);
  }

  /** Quantas falhas: 0 ou 1. */
  private async tentar(organizacaoId: string, hoje: DataDeNegocio): Promise<number> {
    try {
      await this.conferir(organizacaoId, hoje);
      return 0;
    } catch (erro) {
      const alvo = { job: this.nome, organizacaoId };
      this.deps.logger.error({ err: erro, ...alvo }, 'falha na conferência de saldos');
      this.deps.rastreador.capturar(erro, alvo);
      return 1;
    }
  }

  /**
   * O log e o alerta só depois do COMMIT: o aviso desfeito volta na retentativa, e o alerta com ele. Se o
   * processo cair entre o COMMIT e o alerta, ele não se repete: ficam o aviso gravado e o log de cada dia.
   */
  private async conferir(organizacaoId: string, hoje: DataDeNegocio): Promise<void> {
    const { banco, logger, rastreador } = this.deps;
    const { contas, alertar } = await banco.comSistema(
      async (tx) => this.achar(tx, organizacaoId, hoje),
      LIMITE_DA_EMPRESA,
    );
    if (contas.length === 0) return;
    const alvo = { job: this.nome, organizacaoId };
    logger.warn({ ...alvo, contaIds: contas.map(({ contaId }) => contaId) }, 'saldo diferente do livro');
    if (!alertar) return;
    rastreador.alertar('saldo de conta diferente do livro', { ...alvo, quantidade: contas.length });
  }

  private async achar(tx: Tx, organizacaoId: string, hoje: DataDeNegocio): Promise<Achado> {
    const { conferencia, aviso } = this.deps;
    const contas = await conferencia.divergentes(tx, organizacaoId);
    if (contas.length === 0) return { contas, alertar: false };
    return { contas, alertar: await aviso.gravar(tx, { organizacaoId, contas, hoje }) };
  }
}
