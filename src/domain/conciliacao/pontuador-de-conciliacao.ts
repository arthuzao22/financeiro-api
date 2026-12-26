import type { Candidata, LinhaPendente } from './candidata.js';
import { Concorrentes, type Concorrente } from './concorrentes.js';
import type { CriteriosDeConciliacao } from './criterios-de-conciliacao.js';
import { MelhoresDaLinha } from './melhores-da-linha.js';

/** Só `alta` entra no aceite em lote. */
export type Confianca = 'alta' | 'media';

export interface Sugestao {
  readonly candidata: Candidata;
  readonly pontos: number;
  readonly confianca: Confianca;
}

export interface SugestoesDaLinha {
  readonly linhaId: string;
  /** Da melhor para a pior, até `MAXIMO_POR_LINHA`. */
  readonly sugestoes: readonly Sugestao[];
}

/** Quantas linhas podem ser de cada candidata. */
function contarDisputas(listas: readonly (readonly Concorrente[])[]): ReadonlyMap<Candidata, number> {
  const linhasPorLista = new Map<readonly Concorrente[], number>();
  for (const lista of listas) linhasPorLista.set(lista, (linhasPorLista.get(lista) ?? 0) + 1);
  const disputas = new Map<Candidata, number>();
  for (const [lista, linhas] of linhasPorLista) {
    for (const { candidata } of lista) disputas.set(candidata, (disputas.get(candidata) ?? 0) + linhas);
  }
  return disputas;
}

/** Dá nota às candidatas de cada linha do extrato. Não liga nada: quem aceita é a pessoa. */
export class PontuadorDeConciliacao {
  constructor(private readonly criterios: CriteriosDeConciliacao) {}

  /**
   * `linhas` são todas as pendentes que podem disputar as candidatas, e não só as da página: a disputa com
   * uma linha que não veio passaria despercebida, e a sugestão sairia `alta`.
   */
  sugerir(linhas: readonly LinhaPendente[], candidatas: readonly Candidata[]): readonly SugestoesDaLinha[] {
    const concorrentes = new Concorrentes(candidatas, this.criterios);
    const disputas = contarDisputas(linhas.map((linha) => concorrentes.da(linha)));
    return linhas.map((linha) => {
      const melhores = this.avaliar(linha, concorrentes.da(linha));
      const sugestoes = melhores.notas().map((nota): Sugestao => {
        const alta = disputas.get(nota.candidata) === 1 && melhores.destaca(nota);
        return { candidata: nota.candidata, pontos: nota.pontos, confianca: alta ? 'alta' : 'media' };
      });
      return { linhaId: linha.id, sugestoes };
    });
  }

  private avaliar({ descricao }: LinhaPendente, lista: readonly Concorrente[]): MelhoresDaLinha {
    const melhores = new MelhoresDaLinha();
    if (lista.length === 0) return melhores;
    const avaliarTexto = this.criterios.texto.paraLinha(descricao);
    for (const concorrente of lista) melhores.adicionar(concorrente, avaliarTexto(concorrente.pessoa));
    return melhores;
  }
}
