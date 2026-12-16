/** O que a árvore olha de cada nó (categoria, centro de custo). */
export interface NoDeArvore {
  readonly id: string;
  readonly paiId: string | null;
  readonly codigo: string;
  readonly ativo: boolean;
}

/** Um nó e o nível dele na árvore (raiz = 1). */
export interface NoComNivel<N extends NoDeArvore> {
  readonly no: N;
  readonly nivel: number;
}

/** Ordem do código como o `COLLATE "C"` do banco (unidade a unidade). */
function porCodigo(a: NoDeArvore, b: NoDeArvore): number {
  if (a.codigo === b.codigo) return 0;
  return a.codigo < b.codigo ? -1 : 1;
}

function agruparPorPai<N extends NoDeArvore>(nos: readonly N[]): Map<string | null, N[]> {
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
 * Uma árvore de cadastro da empresa (plano de contas, centros de custo), imutável. As regras
 * conferem a árvore já com a proposta (`comProposta`): o estado final, não a diferença. As subidas
 * pelos pais param depois de tantos passos quantos são os nós (um ciclo nunca prende o laço).
 */
export class Arvore<N extends NoDeArvore> {
  private readonly porId: ReadonlyMap<string, N>;
  private readonly filhas: ReadonlyMap<string | null, readonly N[]>;

  private constructor(nos: readonly N[]) {
    this.porId = new Map(nos.map((no) => [no.id, no]));
    this.filhas = agruparPorPai(nos);
  }

  static de<T extends NoDeArvore>(nos: readonly T[]): Arvore<T> {
    return new Arvore(nos);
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

  /** Outro nó (ativo ou inativo) já usa o código. */
  codigoEmUso(codigo: string, exceto: string): boolean {
    return this.encontrar((no) => no.codigo === codigo && no.id !== exceto) !== undefined;
  }

  /** O primeiro nó (ordem de inserção) que atende ao critério. */
  encontrar(criterio: (no: N) => boolean): N | undefined {
    return [...this.porId.values()].find(criterio);
  }

  /** A árvore com o nó trocado (mesmo id) ou acrescentado (id novo). */
  comProposta(proposta: N): Arvore<N> {
    const nos = [...this.porId.values()].filter((no) => no.id !== proposta.id);
    return Arvore.de([...nos, proposta]);
  }

  /** Subindo pelos pais, volta ao próprio nó (inclui ser pai de si). */
  temCiclo(id: string): boolean {
    let atual = this.no(id)?.paiId ?? null;
    for (let passo = 0; atual !== null && passo <= this.porId.size; passo += 1) {
      if (atual === id) return true;
      atual = this.no(atual)?.paiId ?? null;
    }
    return false;
  }

  /** Raiz = 1. `null` se o nó não existe ou não chega a uma raiz (ciclo). */
  nivelDe(id: string): number | null {
    let atual = this.no(id);
    for (let nivel = 1; atual !== undefined && nivel <= this.porId.size; nivel += 1) {
      if (atual.paiId === null) return nivel;
      atual = this.no(atual.paiId);
    }
    return null;
  }

  /** Quantos níveis há abaixo do nó (folha = 0). */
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
