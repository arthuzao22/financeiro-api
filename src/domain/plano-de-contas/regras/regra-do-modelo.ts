import type {
  CategoriaDoModelo,
  EntradaDoModelo,
  ProblemaDoModelo,
  RegraDeProblema,
} from '../entrada-do-modelo.js';
import type { IndiceDoModelo } from '../indice-do-modelo.js';

/** Uma regra entre itens do modelo (D44): devolve um problema por item que a viola. */
export interface RegraDoModelo {
  conferir(entrada: EntradaDoModelo, indice: IndiceDoModelo): ProblemaDoModelo[];
}

/** Os problemas de `regra` nas categorias que `viola` aponta. */
export function categoriasQueViolam(
  regra: RegraDeProblema,
  categorias: readonly CategoriaDoModelo[],
  viola: (categoria: CategoriaDoModelo) => boolean,
): ProblemaDoModelo[] {
  return categorias.filter(viola).map((categoria) => ({ regra, codigo: categoria.codigo }));
}

/** Os itens cuja chave já apareceu num item anterior (a partir da segunda ocorrência). */
export function repeticoes<T>(itens: readonly T[], chave: (item: T) => string | number | null): T[] {
  const vistas = new Set<string | number>();
  return itens.filter((item) => {
    const valor = chave(item);
    if (valor === null) return false;
    if (vistas.has(valor)) return true;
    vistas.add(valor);
    return false;
  });
}
