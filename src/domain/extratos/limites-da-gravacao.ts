import type { ContaDoArquivo } from './conta-do-arquivo.js';
import { cortarTexto } from './cortar-texto.js';
import type { AvisoDoArquivo, ContaDaLeitura, ExtratoLido } from './leitor-de-extrato.js';
import { textoVisivel } from './texto-visivel.js';

/** Iguais aos CHECKs de `importacoes_extrato` e `importacao_linhas`. */
export const MAXIMO_DA_DESCRICAO = 500;
const MAXIMO_DE_AVISOS_DA_IMPORTACAO = 20;
export const MAXIMO_DE_AVISOS_DA_LINHA = 5;
export const MAXIMO_DAS_CONTAS_EM_BYTES = 8_192;
/** Muitas mais que isto nunca caberiam: evita medir uma lista enorme conta a conta. */
const MAXIMO_DE_OUTRAS_CONTAS = 100;

/** As contas que o arquivo diz ter, como ficam gravadas. */
export interface ContasDoArquivo {
  readonly lida: ContaDoArquivo | null;
  readonly outras: readonly ContaDoArquivo[];
}

/** Até 500 caracteres, sem os invisíveis. Só para gravar: a impressão digital usa a descrição inteira. */
export function descricaoGravada(descricao: string): string {
  return cortarTexto(textoVisivel(descricao), MAXIMO_DA_DESCRICAO);
}

/** Recuado, o JSON daqui nunca é menor que o texto do `jsonb`, que é o que o banco mede. */
const bytesDe = (contas: ContasDoArquivo): number => Buffer.byteLength(JSON.stringify(contas, null, 1));

/** Sem os invisíveis; só com eles, é como não ter. Só para gravar, como a descrição. */
export function documentoGravado(documento: string | null): string | null {
  const visivel = textoVisivel(documento ?? '');
  return visivel === '' ? null : visivel;
}

const visivelOuNulo = (texto: string | null): string | null => (texto === null ? null : textoVisivel(texto));

const contaVisivel = ({ banco, agencia, numero, tipo }: ContaDoArquivo): ContaDoArquivo => ({
  banco: visivelOuNulo(banco),
  agencia: visivelOuNulo(agencia),
  numero: textoVisivel(numero),
  tipo: visivelOuNulo(tipo),
});

/** Sem caracteres invisíveis. A conta lida sempre entra; das outras, as primeiras que couberem. */
export function contasGravadas({ doArquivo, outras }: ContaDaLeitura): ContasDoArquivo {
  let contas: ContasDoArquivo = {
    lida: doArquivo === null ? null : contaVisivel(doArquivo),
    outras: outras.slice(0, MAXIMO_DE_OUTRAS_CONTAS).map(contaVisivel),
  };
  while (contas.outras.length > 0 && bytesDe(contas) > MAXIMO_DAS_CONTAS_EM_BYTES) {
    contas = { ...contas, outras: contas.outras.slice(0, -1) };
  }
  return contas;
}

/** Os da leitura, mais `outras_contas_cortadas` quando nem todas as contas do arquivo couberam. */
export function avisosGravados({
  conta,
  avisos,
}: Pick<ExtratoLido, 'conta' | 'avisos'>): readonly AvisoDoArquivo[] {
  const cortadas = contasGravadas(conta).outras.length < conta.outras.length;
  const todos: readonly AvisoDoArquivo[] = cortadas ? [...avisos, 'outras_contas_cortadas'] : avisos;
  return todos.slice(0, MAXIMO_DE_AVISOS_DA_IMPORTACAO);
}
