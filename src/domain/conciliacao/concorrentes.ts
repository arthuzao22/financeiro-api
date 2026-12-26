import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { GRUPOS, type Candidata, type LinhaPendente } from './candidata.js';
import type { CriteriosDeConciliacao } from './criterios-de-conciliacao.js';
import { TextosDasPessoas, type TextoDaPessoa } from './criterios/texto-da-pessoa.js';

/** Candidata com o valor da linha e dentro da janela. */
export interface Concorrente {
  readonly candidata: Candidata;
  readonly pessoa: TextoDaPessoa | null;
  /** Valor e data; falta o texto. */
  readonly pontos: number;
}

type DoDia = ReadonlyMap<bigint, readonly Concorrente[]>;

const NENHUMA: readonly Concorrente[] = [];

/** Grupo, data e id: a ordem que desempata pontos iguais, sem escolher ninguém. */
function comparar(uma: Candidata, outra: Candidata): number {
  const grupos = GRUPOS.indexOf(uma.grupo) - GRUPOS.indexOf(outra.grupo);
  return grupos || outra.datas[0].diasAte(uma.datas[0]) || (uma.id < outra.id ? -1 : 1);
}

/** As candidatas indexadas por centavos, um índice por data de linha: o valor da parcela muda com o dia. */
export class Concorrentes {
  private readonly preparadas: readonly Omit<Concorrente, 'pontos'>[];
  private readonly dias = new Map<string, DoDia>();

  constructor(
    candidatas: readonly Candidata[],
    private readonly criterios: Omit<CriteriosDeConciliacao, 'texto'>,
  ) {
    const textos = new TextosDasPessoas();
    this.preparadas = candidatas
      .filter(({ sugerivel }) => sugerivel)
      .sort(comparar)
      .map((candidata) => ({
        candidata,
        pessoa: candidata.pessoa === null ? null : textos.da(candidata.pessoa),
      }));
  }

  /** Na ordem de `comparar`. Linhas de mesma data e valor recebem a mesma lista. */
  da({ data, valor }: LinhaPendente): readonly Concorrente[] {
    const chave = data.paraTexto();
    const doDia = this.dias.get(chave) ?? this.indexar(data);
    this.dias.set(chave, doDia);
    return doDia.get(this.criterios.valor.chaveDe(valor)) ?? NENHUMA;
  }

  private indexar(data: DataDeNegocio): DoDia {
    const indice = new Map<bigint, Concorrente[]>();
    for (const preparada of this.preparadas) {
      const daData = this.criterios.data.pontuar(data, preparada.candidata);
      if (daData === null) continue;
      // Campo a campo: com espalhamento (`...`), o laço das notas ficou dez vezes mais lento.
      const { candidata, pessoa } = preparada;
      const concorrente = { candidata, pessoa, pontos: this.criterios.valor.pontos + daData };
      for (const chave of this.criterios.valor.chavesDa(preparada.candidata, data)) {
        const lista = indice.get(chave) ?? [];
        lista.push(concorrente);
        indice.set(chave, lista);
      }
    }
    return indice;
  }
}
