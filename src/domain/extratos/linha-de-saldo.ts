import { normalizarDescricao } from './normalizador-de-descricao.js';

const TEXTOS_DE_SALDO: ReadonlySet<string> = new Set([
  'SALDO',
  'SALDO ANTERIOR',
  'SALDO DO DIA',
  'SALDO ATUAL',
  'SALDO FINAL',
  'SALDO DISPONIVEL',
  'SALDO BLOQUEADO',
]);

/** No fim do texto já normalizado: dia e mês (com ou sem ano), ou ano, mês e dia. */
const DATAS_NO_FIM = [
  / (?:0[1-9]|[12]\d|3[01]) (?:0[1-9]|1[0-2])(?: \d{4}| \d{2})?$/,
  / \d{4} (?:0[1-9]|1[0-2]) (?:0[1-9]|[12]\d|3[01])$/,
];

/** "S A L D O": letras soltas, escritas com espaço entre elas. */
const LETRAS_SOLTAS = /(?<![A-Z0-9])[A-Z](?: [A-Z])+(?![A-Z0-9])/g;
const semEspacos = (texto: string): string => texto.replaceAll(' ', '');
const SALDO_SEM_ESPACOS: ReadonlySet<string> = new Set(Array.from(TEXTOS_DE_SALDO, semEspacos));

/** Entre as letras soltas se perde o espaço das palavras: aí a comparação é sem espaço nenhum. */
function ehTextoDeSaldo(texto: string): boolean {
  if (TEXTOS_DE_SALDO.has(texto)) return true;
  const juntado = texto.replace(LETRAS_SOLTAS, semEspacos);
  return juntado !== texto && SALDO_SEM_ESPACOS.has(semEspacos(juntado));
}

/**
 * Linha que informa o saldo e não move dinheiro. Só pelo texto exato, com data opcional no fim: por prefixo,
 * "SALDO DEVEDOR ACORDO", que é um pagamento, sumiria.
 */
export function ehLinhaDeSaldo(texto: string): boolean {
  const normalizado = normalizarDescricao(texto);
  if (ehTextoDeSaldo(normalizado)) return true;
  return DATAS_NO_FIM.some((data) => ehTextoDeSaldo(normalizado.replace(data, '')));
}
