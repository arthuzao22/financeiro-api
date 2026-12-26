import type { ResolvedorDeAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import type { AtorDoTenant } from '../../../domain/permissoes/ator.js';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroPermissao } from '../../../shared/errors/index.js';
import type { LeitorDeModulos } from '../../../shared/http/leitor-de-modulos.js';
import type { AprovacoesPendentesRepository } from '../repositories/aprovacoes-pendentes.repository.js';
import type {
  AssinaturaComModulos,
  AssinaturasDaEmpresaRepository,
  CoberturaDaEmpresa,
} from '../repositories/assinaturas-da-empresa.repository.js';

export interface DependenciasModulosDaEmpresa {
  readonly banco: Banco;
  readonly assinaturas: AssinaturasDaEmpresaRepository;
  readonly pendentes: AprovacoesPendentesRepository;
  readonly resolvedor: ResolvedorDeAssinatura;
  /** Relógio do servidor (trocável nos testes). */
  readonly agora: () => Date;
}

/** A assinatura que cobre a empresa hoje, com os módulos ativos que ela dá. */
export interface CoberturaVigente {
  readonly assinatura: AssinaturaComModulos;
  readonly modulos: ModulosAtivos;
}

/**
 * Módulos ativos da empresa (RN-23, `docs/01` §4): a assinatura vigente que a cobre hoje, no fuso
 * da empresa (a do grupo ativo, se houver; senão a própria), dá os módulos do plano e os extras;
 * os sempre ativos entram sempre. Sem assinatura vigente: só os sempre ativos (D34).
 *
 * Lido do banco a cada chamada (uma transação `comTenant`), sem cache: desligar um módulo vale na
 * requisição seguinte.
 */
export class ModulosDaEmpresaService implements LeitorDeModulos {
  constructor(private readonly deps: DependenciasModulosDaEmpresa) {}

  /**
   * Os módulos **efetivos**, para permissões, /auth/me e `exigirModulo`: os contratados e, enquanto
   * houver solicitação de aprovação pendente (de título ou de excesso), `aprovacoes`, mesmo com a
   * assinatura vencida ou encerrada (D64 e).
   */
  async ativosDa(ator: AtorDoTenant): Promise<ModulosAtivos> {
    const { organizacaoId } = ator;
    return this.deps.banco.comTenant(ator, async (tx) => {
      const contratados = await this.contratadosNa(tx, organizacaoId);
      if (contratados.tem('aprovacoes')) return contratados;
      const pendentes = await this.deps.pendentes.existem(tx, organizacaoId);
      return pendentes ? contratados.com('aprovacoes') : contratados;
    });
  }

  /** Só os **contratados**, relidos na transação de quem grava: decidem a alçada do título novo (S5.4). */
  async contratadosNa(tx: Tx, organizacaoId: string): Promise<ModulosAtivos> {
    return this.resolver(await this.deps.assinaturas.lerCobertura(tx, organizacaoId));
  }

  /**
   * O módulo segue contratado, relido na transação de quem grava (S6.8); senão, 403 `modulo_inativo` com
   * `detalhes.modulo`, como `exigirModulo`. Sem trava: desligado logo depois da leitura, este pedido ainda
   * passa.
   */
  async exigirContratado(tx: Tx, organizacaoId: string, modulo: Modulo): Promise<void> {
    const contratados = await this.contratadosNa(tx, organizacaoId);
    if (!contratados.tem(modulo)) throw new ErroPermissao('modulo_inativo', { modulo });
  }

  /** A assinatura que cobre a empresa hoje (RN-23), ou null (S2.6: `GET /organizacao/assinatura`). */
  async vigenteDa(ator: AtorDoTenant): Promise<CoberturaVigente | null> {
    const { banco, assinaturas } = this.deps;
    const cobertura = await banco.comTenant(ator, async (tx) =>
      assinaturas.lerCobertura(tx, ator.organizacaoId),
    );
    const vigente = this.vigente(cobertura);
    return vigente === null
      ? null
      : { assinatura: vigente, modulos: ModulosAtivos.daAssinatura(vigente.modulos) };
  }

  private resolver(cobertura: CoberturaDaEmpresa | null): ModulosAtivos {
    const vigente = this.vigente(cobertura);
    return vigente === null ? ModulosAtivos.semAssinatura() : ModulosAtivos.daAssinatura(vigente.modulos);
  }

  private vigente(cobertura: CoberturaDaEmpresa | null): AssinaturaComModulos | null {
    if (cobertura === null) return null;
    const hoje = DataDeNegocio.hoje(this.deps.agora(), cobertura.fuso);
    return this.deps.resolvedor.resolver(cobertura.candidatas, hoje);
  }
}
