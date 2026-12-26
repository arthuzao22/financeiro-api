import type { CodigoDeRecusa } from '../leitor-de-extrato.js';
import { RecusaDoArquivo } from '../recusa-do-arquivo.js';
import { ContadorDeLinhas } from './contador-de-linhas.js';

/** `<NOME>`, `</NOME>`, `<NOME/>`, e `<?...>` ou `<!...>`. */
export type TipoDeMarca = 'abre' | 'fecha' | 'vazia' | 'instrucao';

interface NomeDaMarca {
  readonly tipo: TipoDeMarca;
  /** Em maiúsculas; vazio na instrução. */
  readonly nome: string;
  /** Só o nome entre `<` e `>`, sem atributo nem outro texto. */
  readonly exata: boolean;
}

export interface MarcaDoOfx extends NomeDaMarca {
  /** Até o próximo `<`, sem espaços em volta, com as quebras de linha e as entidades. */
  readonly texto: string;
  /** Depois do texto vem uma quebra de linha. */
  readonly terminaALinha: boolean;
  readonly linha: number;
}

/** Marca maior que isto não se lê. */
const MAXIMO_DA_MARCA = 200;
const NOME = /^(\/?)([A-Z][\w.:-]*)(?=[\s/]|$)\s*(\/?)(.*)$/s;
const INSTRUCAO: NomeDaMarca = { tipo: 'instrucao', nome: '', exata: true };

/** Comentário e CDATA esconderiam ou mudariam lançamentos: recusados, como a entidade externa. */
const PROIBIDAS: readonly (readonly [string, CodigoDeRecusa])[] = [
  ['!DOCTYPE', 'arquivo_com_entidades'],
  ['!ENTITY', 'arquivo_com_entidades'],
  ['!--', 'marcacao_nao_suportada'],
  ['![CDATA[', 'marcacao_nao_suportada'],
];

const recusar = (codigo: CodigoDeRecusa): never => {
  throw new RecusaDoArquivo(codigo);
};

function tipoDaMarca(fecha: string, vazia: string): TipoDeMarca {
  if (fecha !== '') return 'fecha';
  return vazia === '' ? 'abre' : 'vazia';
}

/** A marca que não se lê recusa o arquivo: pular levaria junto o valor dela. */
function lerNome(trecho: string): NomeDaMarca {
  const maiusculo = trecho.toUpperCase();
  const proibida = PROIBIDAS.find(([inicio]) => maiusculo.startsWith(inicio));
  if (proibida !== undefined) return recusar(proibida[1]);
  if (/^[?!]/.test(trecho)) return INSTRUCAO;
  const lido = NOME.exec(maiusculo.slice(0, Math.max(trecho.indexOf('>'), 0)));
  if (lido === null) return recusar('arquivo_malformado');
  const [, fecha = '', nome = '', vazia = '', resto = ''] = lido;
  return { tipo: tipoDaMarca(fecha, vazia), nome, exata: resto === '' };
}

/**
 * As marcas do OFX 1.x (SGML, em que o campo pode não fechar) e do 2.x (XML), em ordem. Uma passada: cada
 * trecho vai de um `<` ao seguinte, e nada é procurado duas vezes no mesmo pedaço do texto.
 */
export function* marcasDoOfx(texto: string): Generator<MarcaDoOfx> {
  const linhas = new ContadorDeLinhas(texto);
  let inicio = texto.indexOf('<');
  while (inicio !== -1) {
    const proximo = texto.indexOf('<', inicio + 1);
    const trecho = texto.slice(inicio + 1, proximo === -1 ? texto.length : proximo);
    const { tipo, nome, exata } = lerNome(trecho.slice(0, MAXIMO_DA_MARCA));
    linhas.avancarAte(inicio);
    const depois = trecho.slice(trecho.indexOf('>') + 1);
    const semFim = depois.trimEnd();
    const terminaALinha = depois.includes('\n', semFim.length);
    yield { tipo, nome, exata, texto: semFim.trimStart(), terminaALinha, linha: linhas.linha };
    inicio = proximo;
  }
}
