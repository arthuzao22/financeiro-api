import type { Tx } from '../../../infra/db/banco.js';
import { ErroConflito } from '../../../shared/errors/index.js';
import type { ModulosDasEmpresasService } from '../../organizacoes/services/modulos-das-empresas.service.js';
import type {
  EmpresaComPendentes,
  EscopoDaRetirada,
  TitulosAguardandoRepository,
} from '../repositories/titulos-aguardando.repository.js';
import type { TravaDoModuloRepository } from '../repositories/trava-do-modulo.repository.js';

export interface DependenciasDaRetirada {
  readonly trava: Pick<TravaDoModuloRepository, 'comExclusiva'>;
  readonly aguardando: Pick<TitulosAguardandoRepository, 'contar'>;
  readonly modulos: Pick<ModulosDasEmpresasService, 'comModulo'>;
}

/** Teto de empresas listadas em `detalhes`; o total vai em `quantidadeDeEmpresas`. */
const MAXIMO_DE_EMPRESAS = 20;

function titulosAguardando(empresas: readonly EmpresaComPendentes[]): ErroConflito {
  return new ErroConflito('titulos_aguardando_aprovacao', {
    titulos: empresas.reduce((soma, empresa) => soma + empresa.titulos, 0),
    excessos: empresas.reduce((soma, empresa) => soma + empresa.excessos, 0),
    quantidadeDeEmpresas: empresas.length,
    empresas: empresas.slice(0, MAXIMO_DE_EMPRESAS),
    haMais: empresas.length > MAXIMO_DE_EMPRESAS,
  });
}

/**
 * A plataforma não tira o módulo `aprovacoes` de empresa com solicitação pendente, de título ou de excesso
 * de multa e juros (D64). Só para ação que pode tirá-lo hoje: a trava para os lançamentos de todas as
 * empresas enquanto a ação roda.
 */
export class RetiradaDoModuloService {
  constructor(private readonly deps: DependenciasDaRetirada) {}

  /**
   * Chame como primeiro passo da transação. Trava exclusiva → quem tem solicitação pendente e o módulo
   * hoje → `escrita` → alguma ficou sem ele? 409 `titulos_aguardando_aprovacao`, que desfaz tudo. Quem
   * já estava sem o módulo não impede outra mudança. Trava que demora, da exclusiva ou da `escrita`: 409
   * `modulo_em_uso`.
   */
  async protegendo<T>(tx: Tx, escopo: EscopoDaRetirada, escrita: () => Promise<T>): Promise<T> {
    return this.deps.trava.comExclusiva(tx, async () => this.conferindo(tx, escopo, escrita));
  }

  private async conferindo<T>(tx: Tx, escopo: EscopoDaRetirada, escrita: () => Promise<T>): Promise<T> {
    const pendentes = await this.deps.aguardando.contar(tx, escopo);
    const antes = await this.comOModulo(tx, pendentes);
    const resultado = await escrita();
    const depois = new Set(await this.comOModulo(tx, antes));
    const perderam = antes.filter((empresa) => !depois.has(empresa));
    if (perderam.length > 0) throw titulosAguardando(perderam);
    return resultado;
  }

  /** As mesmas empresas (e na mesma ordem), só as que têm o módulo agora. */
  private async comOModulo(
    tx: Tx,
    empresas: readonly EmpresaComPendentes[],
  ): Promise<readonly EmpresaComPendentes[]> {
    if (empresas.length === 0) return [];
    const ids = empresas.map((empresa) => empresa.organizacaoId);
    const comModulo = await this.deps.modulos.comModulo(tx, { modulo: 'aprovacoes', organizacaoIds: ids });
    return empresas.filter((empresa) => comModulo.has(empresa.organizacaoId));
  }
}
