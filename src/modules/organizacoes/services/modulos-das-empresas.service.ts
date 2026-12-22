import type { ResolvedorDeAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import type {
  CandidataDaEmpresa,
  CoberturasDasEmpresasRepository,
} from '../repositories/coberturas-das-empresas.repository.js';

export interface DependenciasModulosDasEmpresas {
  readonly coberturas: Pick<CoberturasDasEmpresasRepository, 'ler'>;
  readonly resolvedor: ResolvedorDeAssinatura;
  /** Relógio do servidor (trocável nos testes). */
  readonly agora: () => Date;
}

export interface ConsultaDeModulo {
  readonly modulo: Modulo;
  readonly organizacaoIds: readonly string[];
}

/** Módulos contratados de várias empresas (RN-23), na transação `comAdmin` de quem chama. */
export class ModulosDasEmpresasService {
  constructor(private readonly deps: DependenciasModulosDasEmpresas) {}

  /** Das empresas dadas, as que têm o módulo hoje, cada uma no seu fuso. */
  async comModulo(tx: Tx, { modulo, organizacaoIds }: ConsultaDeModulo): Promise<ReadonlySet<string>> {
    const candidatas = await this.deps.coberturas.ler(tx, organizacaoIds);
    const agora = this.deps.agora();
    return new Set(
      organizacaoIds.filter((id) => {
        const daEmpresa = candidatas.filter((candidata) => candidata.organizacaoId === id);
        return this.modulosEm(agora, daEmpresa).tem(modulo);
      }),
    );
  }

  private modulosEm(agora: Date, candidatas: readonly CandidataDaEmpresa[]): ModulosAtivos {
    const [primeira] = candidatas;
    if (primeira === undefined) return ModulosAtivos.semAssinatura();
    const vigente = this.deps.resolvedor.resolver(candidatas, DataDeNegocio.hoje(agora, primeira.fuso));
    return ModulosAtivos.daAssinatura(vigente?.modulos ?? []);
  }
}
