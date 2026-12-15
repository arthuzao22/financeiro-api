import type { AtorDoTenant } from '../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../domain/permissoes/modulos-ativos.js';
import { MODULOS, type Modulo } from '../../domain/permissoes/modulos.js';
import type { LeitorDeModulos } from '../../shared/http/leitor-de-modulos.js';

/**
 * Dublê do `ModulosDaEmpresaService` para os testes sem banco: devolve sempre os módulos dados
 * (mais os sempre ativos, como a assinatura real) e guarda quem perguntou.
 */
export class LeitorDeModulosEmMemoria implements LeitorDeModulos {
  readonly perguntas: AtorDoTenant[] = [];

  constructor(private readonly modulos: readonly Modulo[]) {}

  /** Todos os módulos do catálogo ativos: para os testes que não são sobre o plano. */
  static comTodos(): LeitorDeModulosEmMemoria {
    return new LeitorDeModulosEmMemoria([...MODULOS]);
  }

  async ativosDa(ator: AtorDoTenant): Promise<ModulosAtivos> {
    this.perguntas.push(ator);
    return Promise.resolve(ModulosAtivos.daAssinatura(this.modulos));
  }
}
