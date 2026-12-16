/**
 * Níveis abaixo da raiz (raiz = 0) a partir dos quais um nó de árvore (categoria, centro de custo) é
 * recusado. Iguala o teto do gatilho `arvore_tem_ciclo` (migration 20261216131318_cadastros): ele sobe
 * até 100 ancestrais e trata `nivel >= 100` como ciclo, o que recusa o nó a 99 níveis ou mais da raiz.
 * Sem esta regra, a cadeia funda passaria no domínio e o banco a recusaria (500).
 */
export const PROFUNDIDADE_MAXIMA_RECUSADA = 99;
