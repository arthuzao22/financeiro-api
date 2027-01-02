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

/** Módulos contratados sem depender da empresa da sessão (RN-23): em `comAdmin` ou `comSistema`. */
export class ModulosDasEmpresasService {
  constructor(private readonly deps: DependenciasModulosDasEmpresas) {}

  /** Os de uma empresa, para a alçada no worker (S8.4): o mesmo que `ModulosDaEmpresaService.contratadosNa`. */
  async contratadosNa(tx: Tx, organizacaoId: string): Promise<ModulosAtivos> {
    return this.modulosEm(this.deps.agora(), await this.deps.coberturas.ler(tx, [organizacaoId]));
  }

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
