import { type Modulo, naOrdemDoCatalogo } from '../permissoes/modulos.js';

/** O que muda entre dois conjuntos de módulos do plano, na ordem do catálogo. */
export interface DiferencaDeModulos {
  readonly retirados: readonly Modulo[];
  readonly incluidos: readonly Modulo[];
}

/**
 * Conjunto de módulos contratáveis de um plano (S2.3), sem repetição e na ordem do catálogo. Quem
 * garante que só entram contratáveis é o validator (entrada) e o CHECK do banco (gravado).
 */
export class ModulosDoPlano {
  private constructor(private readonly modulos: readonly Modulo[]) {}

  static de(modulos: Iterable<Modulo>): ModulosDoPlano {
    return new ModulosDoPlano(Object.freeze(naOrdemDoCatalogo(modulos)));
  }

  listar(): readonly Modulo[] {
    return this.modulos;
  }

  /** `retirados`: estão aqui e não no `novo`; `incluidos`: o contrário. */
  diferencaPara(novo: ModulosDoPlano): DiferencaDeModulos {
    const atuais: ReadonlySet<Modulo> = new Set(this.modulos);
    const novos: ReadonlySet<Modulo> = new Set(novo.modulos);
    return {
      retirados: this.modulos.filter((modulo) => !novos.has(modulo)),
      incluidos: novo.modulos.filter((modulo) => !atuais.has(modulo)),
    };
  }

  igual(outro: ModulosDoPlano): boolean {
    const { retirados, incluidos } = this.diferencaPara(outro);
    return retirados.length === 0 && incluidos.length === 0;
  }
}
