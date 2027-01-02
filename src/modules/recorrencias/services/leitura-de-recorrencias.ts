import type { Tx } from '../../../infra/db/banco.js';
import type { ModeloDaRecorrencia } from '../repositories/linha-da-recorrencia.js';
import type {
  LinhaDoRateioGravada,
  RecorrenciaRateiosRepository,
} from '../repositories/recorrencia-rateios.repository.js';
import type {
  RecorrenciaValoresRepository,
  ValorDaRecorrencia,
} from '../repositories/recorrencia-valores.repository.js';
import type {
  ChaveDaRecorrencia,
  ConsultaDasRecorrencias,
  RecorrenciasRepository,
} from '../repositories/recorrencias.repository.js';

export interface RecorrenciaComValores extends ModeloDaRecorrencia {
  /** Por vigência. */
  readonly valores: readonly ValorDaRecorrencia[];
}

export interface RecorrenciaCompleta extends RecorrenciaComValores {
  readonly rateio: readonly LinhaDoRateioGravada[];
}

export interface RepositoriosDaRecorrencia {
  readonly recorrencias: RecorrenciasRepository;
  readonly rateios: RecorrenciaRateiosRepository;
  readonly valores: RecorrenciaValoresRepository;
}

/** Junta a recorrência às partes, na transação de quem chama. */
export class LeituraDeRecorrencias {
  constructor(private readonly repositorios: RepositoriosDaRecorrencia) {}

  /** `null` se não é desta empresa. */
  async completa(tx: Tx, chave: ChaveDaRecorrencia): Promise<RecorrenciaCompleta | null> {
    const modelo = await this.repositorios.recorrencias.obter(tx, chave);
    if (modelo === null) return null;
    const rateio = await this.repositorios.rateios.da(tx, chave);
    const valores = await this.repositorios.valores.das(tx, chave.organizacaoId, [chave.id]);
    return { ...modelo, rateio, valores };
  }

  /** Duas consultas por página: as recorrências e os valores de todas elas. */
  async pagina(tx: Tx, consulta: ConsultaDasRecorrencias): Promise<RecorrenciaComValores[]> {
    const modelos = await this.repositorios.recorrencias.listar(tx, consulta);
    const ids = modelos.map(({ id }) => id);
    const valores = await this.repositorios.valores.das(tx, consulta.organizacaoId, ids);
    return modelos.map((modelo) => ({
      ...modelo,
      valores: valores.filter(({ recorrenciaId }) => recorrenciaId === modelo.id),
    }));
  }
}
