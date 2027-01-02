import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco } from '../../../infra/db/banco.js';
import type { Job } from '../../../infra/jobs/job.js';
import type { Logger } from '../../../infra/logger.js';
import { assinaturaDoErro } from '../../../infra/observabilidade/assinatura-do-erro.js';
import type { RastreadorDeErros } from '../../../infra/observabilidade/rastreador-de-erros.js';
import type {
  ChaveDaRecorrencia,
  PosicaoAGerar,
  RecorrenciasRepository,
} from '../repositories/recorrencias.repository.js';
import type { GeracaoDeTitulosService } from '../services/geracao-de-titulos.service.js';
import { FalhaDaGeracao } from './falha-da-geracao.js';

export interface DependenciasDoJobDeGeracao {
  readonly banco: Pick<Banco, 'comSistema'>;
  readonly recorrencias: Pick<RecorrenciasRepository, 'aGerar'>;
  readonly geracao: Pick<GeracaoDeTitulosService, 'gerar'>;
  readonly logger: Pick<Logger, 'error'>;
  readonly rastreador: Pick<RastreadorDeErros, 'capturar'>;
  readonly agora: () => Date;
  /** Quantas recorrências por leitura. */
  readonly pagina: number;
}

/** Espera antes de refazer: uma queda curta do banco não custa o dia. */
const RETENTATIVA = { tentativas: 2, intervaloSegundos: 300 } as const;
/** Duas horas: passa por todas as empresas, e o primeiro dia depois de uma parada longa tem muitas datas. */
const PRAZO_SEGUNDOS = 7200;

/**
 * Job `recorrencias.gerar` (S8.4, D120), às 05h de Brasília: gera os títulos de toda recorrência no prazo, em
 * qualquer empresa. Uma falha não impede as outras; no fim, o job falha e o pg-boss refaz: o que já saiu não se
 * repete.
 */
export class GerarRecorrencias implements Job {
  readonly nome = 'recorrencias.gerar';
  readonly agenda = '0 5 * * *';
  readonly retentativa = RETENTATIVA;
  readonly prazoSegundos = PRAZO_SEGUNDOS;

  constructor(private readonly deps: DependenciasDoJobDeGeracao) {}

  async executar(): Promise<void> {
    let falhas = 0;
    for (const chave of await this.listarOuFalhar()) falhas += await this.tentar(chave);
    if (falhas > 0) throw new Error(`${this.nome}: ${String(falhas)} falha(s); o resto foi feito`);
  }

  private async listarOuFalhar(): Promise<PosicaoAGerar[]> {
    try {
      return await this.listar();
    } catch (erro) {
      throw new FalhaDaGeracao(this.nome, erro);
    }
  }

  /** Só ids, lidos antes de gerar: a próxima data muda ao gerar, e a mesma recorrência voltaria adiante. */
  private async listar(): Promise<PosicaoAGerar[]> {
    const { banco, recorrencias, agora, pagina: quantas } = this.deps;
    // Nenhum fuso está mais de um dia à frente do de Brasília.
    const ate = DataDeNegocio.hoje(agora()).somarDias(1);
    const todas: PosicaoAGerar[] = [];
    let lidas = quantas;
    while (lidas === quantas) {
      const apos = todas.at(-1) ?? null;
      const pagina = await banco.comSistema(async (tx) => recorrencias.aGerar(tx, { ate, apos, quantas }));
      todas.push(...pagina);
      lidas = pagina.length;
    }
    return todas;
  }

  /** Quantas falhas: 0 ou 1. No log e no rastreador, só ids, o nome e o código do erro. */
  private async tentar({ organizacaoId, id }: ChaveDaRecorrencia): Promise<number> {
    try {
      await this.deps.geracao.gerar({ organizacaoId, id });
      return 0;
    } catch (erro) {
      const alvo = { job: this.nome, organizacaoId, recorrenciaId: id };
      this.deps.logger.error({ ...assinaturaDoErro(erro), ...alvo }, 'falha ao gerar a recorrência');
      this.deps.rastreador.capturar(new FalhaDaGeracao(this.nome, erro), alvo);
      return 1;
    }
  }
}
