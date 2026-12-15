import { ErroValidacao } from '../../shared/errors/index.js';
import { DataDeNegocio } from '../valores/data-de-negocio.js';

/**
 * Vigência de uma assinatura (`assinaturas_plataforma.vigente_de`/`vigente_ate`): de `de` até
 * `ate`, as duas pontas incluídas (borda `'[]'` da exclusion constraint); `ate` nulo = em aberto.
 * Imutável.
 */
export class Vigencia {
  private constructor(
    readonly de: DataDeNegocio,
    readonly ate: DataDeNegocio | null,
  ) {}

  /** Recusa `ate` antes de `de` com `vigencia_invalida` (o mesmo dia vale). */
  static criar(de: DataDeNegocio, ate: DataDeNegocio | null): Vigencia {
    if (ate?.menorQue(de) === true) throw new ErroValidacao('vigencia_invalida');
    return new Vigencia(de, ate);
  }

  /** "AAAA-MM-DD" do banco; `ate` nulo = em aberto. */
  static deTextos(de: string, ate: string | null): Vigencia {
    return Vigencia.criar(DataDeNegocio.deTexto(de), ate === null ? null : DataDeNegocio.deTexto(ate));
  }

  emAberto(): boolean {
    return this.ate === null;
  }

  /** A data está em [de, ate] (ou em [de, ∞) se em aberto). */
  cobre(data: DataDeNegocio): boolean {
    if (data.menorQue(this.de)) return false;
    return this.ate === null || !data.maiorQue(this.ate);
  }

  toJSON(): { de: string; ate: string | null } {
    return { de: this.de.paraTexto(), ate: this.ate?.paraTexto() ?? null };
  }
}
