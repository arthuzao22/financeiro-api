import { readFileSync } from 'node:fs';

/**
 * Lê a tabela papel × permissão do `docs/02` §6.1 direto do documento, para que os testes
 * comparem o código com a fonte da regra (e não com ele mesmo).
 */

const COLUNA_PARA_PAPEL: Readonly<Record<string, string>> = {
  Admin: 'admin_empresa',
  Financeiro: 'financeiro',
  Aprovador: 'aprovador',
  Operador: 'operador',
  Leitura: 'leitura',
};

export interface TabelaDoDocumento {
  /** Permissões de empresa marcadas com ✓, por papel (chave = papel do banco). */
  readonly porPapel: ReadonlyMap<string, readonly string[]>;
  /** Permissões cuja linha diz "gestor do grupo". */
  readonly doGestorDeGrupo: readonly string[];
  /** Todas as permissões citadas na tabela, na ordem em que aparecem. */
  readonly todas: readonly string[];
}

const celulas = (linha: string): string[] =>
  linha
    .split('|')
    .slice(1, -1)
    .map((celula) => celula.trim());

const permissoesDaCelula = (celula: string): string[] =>
  [...celula.matchAll(/`([a-z_.]+)`/g)].map((achado) => achado[1] ?? '');

function linhasDaSecao(): string[] {
  const texto = readFileSync(new URL('../../../../docs/02-documentacao-tecnica.md', import.meta.url), 'utf8');
  const linhas = texto.split(/\r?\n/);
  const inicio = linhas.findIndex((linha) => linha.startsWith('### 6.1'));
  if (inicio < 0) throw new Error('docs/02 sem a seção "### 6.1"');
  const fim = linhas.findIndex((linha, indice) => indice > inicio && linha.startsWith('#'));
  return linhas.slice(inicio + 1, fim < 0 ? undefined : fim).filter((linha) => linha.startsWith('|'));
}

export function lerTabelaDoDocumento(): TabelaDoDocumento {
  const [cabecalho, , ...corpo] = linhasDaSecao();
  if (cabecalho === undefined) throw new Error('docs/02 §6.1 sem tabela');
  const colunas = celulas(cabecalho);
  const porPapel = new Map<string, string[]>(Object.values(COLUNA_PARA_PAPEL).map((papel) => [papel, []]));
  const doGestorDeGrupo: string[] = [];
  const todas: string[] = [];

  for (const linha of corpo) {
    const valores = celulas(linha);
    const permissoes = permissoesDaCelula(valores[0] ?? '');
    todas.push(...permissoes);
    if (ehLinhaDeGrupo(valores)) {
      doGestorDeGrupo.push(...permissoes);
      continue;
    }
    colunas.forEach((coluna, indice) => {
      const papel = COLUNA_PARA_PAPEL[coluna];
      if (papel !== undefined && valores[indice] === '✓') porPapel.get(papel)?.push(...permissoes);
    });
  }
  return { porPapel, doGestorDeGrupo, todas };
}

/** Linha de grupo: só permissão, módulo e o texto "gestor do grupo". */
function ehLinhaDeGrupo(valores: readonly string[]): boolean {
  return valores.length === 3 && (valores[2] ?? '').includes('gestor do grupo');
}
