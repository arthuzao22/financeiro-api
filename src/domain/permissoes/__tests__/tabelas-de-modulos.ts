import { readFileSync } from 'node:fs';

/**
 * Lê do próprio documento as duas tabelas que a S2.2 transforma em código, para os testes
 * compararem o código com a fonte da regra: os módulos do `docs/01` §4 (ordem e disponibilidade)
 * e a coluna "Módulo" do `docs/02` §6.1 (permissão → módulo).
 */

function linhasDaTabela(arquivo: string, titulo: string): string[][] {
  const texto = readFileSync(new URL(`../../../../docs/${arquivo}`, import.meta.url), 'utf8');
  const linhas = texto.split(/\r?\n/);
  const inicio = linhas.findIndex((linha) => linha.startsWith(titulo));
  if (inicio < 0) throw new Error(`docs/${arquivo} sem a seção "${titulo}"`);
  const fim = linhas.findIndex((linha, indice) => indice > inicio && linha.startsWith('#'));
  const tabela = linhas.slice(inicio + 1, fim < 0 ? undefined : fim).filter((linha) => linha.startsWith('|'));
  return tabela.slice(2).map((linha) =>
    linha
      .split('|')
      .slice(1, -1)
      .map((celula) => celula.trim()),
  );
}

export interface ModuloDoDocumento {
  readonly numero: number;
  readonly nome: string;
  readonly disponibilidade: string;
}

/** `docs/01` §4: uma linha por módulo, na ordem do documento. */
export function lerModulosDoDocumento(): ModuloDoDocumento[] {
  return linhasDaTabela('01-especificacao-produto.md', '## 4. Módulos').map(
    ([numero = '', nome = '', , disponibilidade = '']) => ({ numero: Number(numero), nome, disponibilidade }),
  );
}

export interface LinhaDePermissoes {
  readonly permissoes: readonly string[];
  /** O texto da coluna "Módulo" (ex.: `pagar/receber`, `fluxo / DRE`). */
  readonly modulo: string;
}

/** `docs/02` §6.1: permissões de cada linha e o texto da coluna "Módulo". */
export function lerModulosDasPermissoes(): LinhaDePermissoes[] {
  return linhasDaTabela('02-documentacao-tecnica.md', '### 6.1').map(([permissoes = '', modulo = '']) => ({
    permissoes: [...permissoes.matchAll(/`([a-z_.]+)`/g)].map((achado) => achado[1] ?? ''),
    modulo,
  }));
}
