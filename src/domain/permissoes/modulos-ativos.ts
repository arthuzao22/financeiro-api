import type { Permissao } from './catalogo.js';
import {
  MODULOS,
  MODULOS_SEMPRE_ATIVOS,
  ehDaPlataforma,
  ehModulo,
  modulosDaPermissao,
  type Modulo,
} from './modulos.js';

/**
 * Módulos ativos numa empresa (`docs/01` §4): os sempre ativos, mais os do plano da assinatura
 * que a cobre (RN-23) e os extras dela. `assinaturas` (só da plataforma) nunca entra. Imutável.
 */
export class ModulosAtivos {
  private readonly ativos: ReadonlySet<Modulo>;

  private constructor(modulos: Iterable<Modulo>) {
    this.ativos = new Set([...modulos].filter((modulo) => !ehDaPlataforma(modulo)));
  }

  /**
   * Os da assinatura (plano + extras) mais os sempre ativos. Texto fora do catálogo é descartado
   * (falha fechada). Sem assinatura vigente, chame com lista vazia: só os sempre ativos (D34).
   */
  static daAssinatura(codigos: readonly string[]): ModulosAtivos {
    return new ModulosAtivos([...MODULOS_SEMPRE_ATIVOS, ...codigos.filter(ehModulo)]);
  }

  /** Só os sempre ativos: empresa sem assinatura vigente (D34). */
  static semAssinatura(): ModulosAtivos {
    return ModulosAtivos.daAssinatura([]);
  }

  /** Os mesmos e mais este. */
  com(modulo: Modulo): ModulosAtivos {
    return new ModulosAtivos([...this.ativos, modulo]);
  }

  tem(modulo: Modulo): boolean {
    return this.ativos.has(modulo);
  }

  /** A permissão vale se algum módulo dela estiver ativo (`PERMISSOES_POR_MODULO`). */
  permite(permissao: Permissao): boolean {
    return modulosDaPermissao(permissao).some((modulo) => this.ativos.has(modulo));
  }

  /** Na ordem do catálogo, sem repetição. */
  listar(): Modulo[] {
    return MODULOS.filter((modulo) => this.ativos.has(modulo));
  }
}
