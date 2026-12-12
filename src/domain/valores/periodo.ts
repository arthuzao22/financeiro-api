import { ErroValidacao } from '../../shared/errors/index.js';
import type { Competencia } from './competencia.js';
import { DataDeNegocio } from './data-de-negocio.js';

/** Intervalo fechado de datas de negócio: `inicio` e `fim` entram (o mesmo dia vale). Imutável. */
export class Periodo {
  private constructor(
    readonly inicio: DataDeNegocio,
    readonly fim: DataDeNegocio,
  ) {}

  /** Recusa `inicio` depois de `fim` com `periodo_invalido`. */
  static criar(inicio: DataDeNegocio, fim: DataDeNegocio): Periodo {
    if (inicio.maiorQue(fim)) throw new ErroValidacao('periodo_invalido');
    return new Periodo(inicio, fim);
  }

  static deTextos(inicio: string, fim: string): Periodo {
    return Periodo.criar(DataDeNegocio.deTexto(inicio), DataDeNegocio.deTexto(fim));
  }

  /** Do primeiro ao último dia do mês da competência (2028-02 → 2028-02-01..2028-02-29). */
  static daCompetencia(competencia: Competencia): Periodo {
    return new Periodo(competencia.primeiroDia(), competencia.ultimoDia());
  }

  contem(data: DataDeNegocio): boolean {
    return !data.menorQue(this.inicio) && !data.maiorQue(this.fim);
  }

  igual(outro: Periodo): boolean {
    return this.inicio.igual(outro.inicio) && this.fim.igual(outro.fim);
  }

  /** "AAAA-MM-DD..AAAA-MM-DD". */
  toString(): string {
    return `${this.inicio.paraTexto()}..${this.fim.paraTexto()}`;
  }

  toJSON(): { inicio: string; fim: string } {
    return { inicio: this.inicio.paraTexto(), fim: this.fim.paraTexto() };
  }
}
