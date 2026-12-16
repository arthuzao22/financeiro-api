import type { FuncaoDaCategoria } from './funcao-da-categoria.js';
import type { CodigoDeNatureza } from './natureza.js';

/** O que as regras do plano de contas da empresa olham de cada categoria (S3.5). */
export interface NoDaCategoria {
  readonly id: string;
  readonly paiId: string | null;
  readonly codigo: string;
  readonly natureza: CodigoDeNatureza;
  readonly analitica: boolean;
  readonly ativo: boolean;
  readonly linhaDreId: string | null;
  readonly funcao: FuncaoDaCategoria | null;
}

/** Uma categoria e o nível dela na árvore (raiz = 1). */
export interface NoComNivel<N extends NoDaCategoria> {
  readonly no: N;
  readonly nivel: number;
}

/** Ordem do código como o `COLLATE "C"` do banco (unidade a unidade). */
function porCodigo(a: NoDaCategoria, b: NoDaCategoria): number {
  if (a.codigo === b.codigo) return 0;
  return a.codigo < b.codigo ? -1 : 1;
}

function agruparPorPai<N extends NoDaCategoria>(nos: readonly N[]): Map<string | null, N[]> {
  const filhas = new Map<string | null, N[]>();
  for (const no of nos) {
    const irmas = filhas.get(no.paiId) ?? [];
    irmas.push(no);
    filhas.set(no.paiId, irmas);
  }
  for (const irmas of filhas.values()) irmas.sort(porCodigo);
  return filhas;
}

/**
 * A árvore de categorias da empresa, imutável (S3.5). As regras da categoria conferem a árvore já
 * com a proposta (`comProposta`): o estado final, não a diferença. As subidas pelos pais param
 * depois de tantos passos quantas são as categorias (um ciclo nunca prende o laço).
 */
export class ArvoreDeCategorias<N extends NoDaCategoria = NoDaCategoria> {
  private constructor(
    private readonly porId: ReadonlyMap<string, N>,
    private readonly filhas: ReadonlyMap<string | null, readonly N[]>,
  ) {}

  static de<T extends NoDaCategoria>(nos: readonly T[]): ArvoreDeCategorias<T> {
    return new ArvoreDeCategorias(new Map(nos.map((no) => [no.id, no])), agruparPorPai(nos));
  }

  no(id: string): N | undefined {
    return this.porId.get(id);
  }

  /** Irmãs por código. */
  filhasDe(id: string): readonly N[] {
    return this.filhas.get(id) ?? [];
  }

  temFilhas(id: string): boolean {
    return this.filhasDe(id).length > 0;
  }

  temFilhaAtiva(id: string): boolean {
    return this.filhasDe(id).some((filha) => filha.ativo);
  }

  /** Outra categoria (ativa ou inativa) já usa o código. */
  codigoEmUso(codigo: string, exceto: string): boolean {
    return [...this.porId.values()].some((no) => no.codigo === codigo && no.id !== exceto);
  }

  /** A categoria com essa função, se houver. */
  comFuncao(funcao: FuncaoDaCategoria): N | undefined {
    return [...this.porId.values()].find((no) => no.funcao === funcao);
  }

  /** A árvore com a categoria trocada (mesmo id) ou acrescentada (id novo). */
  comProposta(proposta: N): ArvoreDeCategorias<N> {
    const nos = [...this.porId.values()].filter((no) => no.id !== proposta.id);
    return ArvoreDeCategorias.de([...nos, proposta]);
  }

  /** Subindo pelos pais, volta à própria categoria (inclui ser pai de si). */
  temCiclo(id: string): boolean {
    let atual = this.no(id)?.paiId ?? null;
    for (let passo = 0; atual !== null && passo <= this.porId.size; passo += 1) {
      if (atual === id) return true;
      atual = this.no(atual)?.paiId ?? null;
    }
    return false;
  }

  /** Raiz = 1. `null` se a categoria não existe ou não chega a uma raiz (ciclo). */
  nivelDe(id: string): number | null {
    let atual = this.no(id);
    for (let nivel = 1; atual !== undefined && nivel <= this.porId.size; nivel += 1) {
      if (atual.paiId === null) return nivel;
      atual = this.no(atual.paiId);
    }
    return null;
  }

  /** Quantos níveis há abaixo da categoria (folha = 0). */
  profundidadeMaximaDaSubarvore(id: string): number {
    const vistas = new Set([id]);
    let fronteira = this.filhasDe(id).filter((no) => !vistas.has(no.id));
    let profundidade = 0;
    while (fronteira.length > 0) {
      profundidade += 1;
      for (const no of fronteira) vistas.add(no.id);
      fronteira = fronteira.flatMap((no) => this.filhasDe(no.id)).filter((no) => !vistas.has(no.id));
    }
    return profundidade;
  }

  /** Raízes por código, cada uma seguida das descendentes (irmãs por código), com o nível. */
  emPreOrdem(): NoComNivel<N>[] {
    const saida: NoComNivel<N>[] = [];
    this.descer(null, 1, saida);
    return saida;
  }

  private descer(paiId: string | null, nivel: number, saida: NoComNivel<N>[]): void {
    for (const no of this.filhas.get(paiId) ?? []) {
      saida.push({ no, nivel });
      this.descer(no.id, nivel + 1, saida);
    }
  }
}
