import type { ResolvedorDeAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import type { AtorDoTenant } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco } from '../../../infra/db/banco.js';
import type { LeitorDeModulos } from '../../../shared/http/leitor-de-modulos.js';
import type {
  AssinaturasDaEmpresaRepository,
  CoberturaDaEmpresa,
} from '../repositories/assinaturas-da-empresa.repository.js';

export interface DependenciasModulosDaEmpresa {
  readonly banco: Banco;
  readonly assinaturas: AssinaturasDaEmpresaRepository;
  readonly resolvedor: ResolvedorDeAssinatura;
  /** Relógio do servidor (trocável nos testes). */
  readonly agora: () => Date;
}

/**
 * Módulos ativos da empresa (RN-23, `docs/01` §4): a assinatura vigente que a cobre hoje, no fuso
 * da empresa (a do grupo ativo, se houver; senão a própria), dá os módulos do plano e os extras;
 * os sempre ativos entram sempre. Sem assinatura vigente: só os sempre ativos (D34).
 *
 * Lido do banco a cada chamada (uma transação `comTenant`, uma consulta), sem cache: desligar um
 * módulo vale na requisição seguinte.
 */
export class ModulosDaEmpresaService implements LeitorDeModulos {
  constructor(private readonly deps: DependenciasModulosDaEmpresa) {}

  async ativosDa(ator: AtorDoTenant): Promise<ModulosAtivos> {
    const { banco, assinaturas } = this.deps;
    const cobertura = await banco.comTenant(ator, async (tx) =>
      assinaturas.lerCobertura(tx, ator.organizacaoId),
    );
    return this.resolver(cobertura);
  }

  private resolver(cobertura: CoberturaDaEmpresa | null): ModulosAtivos {
    if (cobertura === null) return ModulosAtivos.semAssinatura();
    const hoje = DataDeNegocio.hoje(this.deps.agora(), cobertura.fuso);
    const vigente = this.deps.resolvedor.resolver(cobertura.candidatas, hoje);
    return vigente === null ? ModulosAtivos.semAssinatura() : ModulosAtivos.daAssinatura(vigente.modulos);
  }
}
