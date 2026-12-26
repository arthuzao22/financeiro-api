import { normalizarDescricao } from '../../extratos/normalizador-de-descricao.js';
import { PONTOS_DO_TEXTO, PONTOS_DO_TEXTO_PARCIAL } from '../pesos-da-conciliacao.js';
import { documentosNoTexto } from './documentos-no-texto.js';
import type { TextoDaPessoa } from './texto-da-pessoa.js';

export interface PontosDoTexto {
  readonly pontos: number;
  /** Os que valem para a confiança: metade do nome só ordena, porque "MARIA" serve a muitas pessoas. */
  readonly firmes: number;
}

export type AvaliadorDeTexto = (pessoa: TextoDaPessoa | null) => PontosDoTexto;

const NADA: PontosDoTexto = { pontos: 0, firmes: 0 };
const PARCIAL: PontosDoTexto = { pontos: PONTOS_DO_TEXTO_PARCIAL, firmes: 0 };
const COMPLETO: PontosDoTexto = { pontos: PONTOS_DO_TEXTO, firmes: PONTOS_DO_TEXTO };
const METADE = 0.5;

function pontosDoNome(naDescricao: ReadonlySet<string>, doNome: readonly string[]): PontosDoTexto {
  let achadas = 0;
  for (const palavra of doNome) achadas += naDescricao.has(palavra) ? 1 : 0;
  if (achadas === 0) return NADA;
  if (achadas === doNome.length) return COMPLETO;
  return achadas >= doNome.length * METADE ? PARCIAL : NADA;
}

/** O nome ou o CPF/CNPJ da pessoa na descrição do extrato. Só soma: sem texto, a candidata continua. */
export class TextoSemelhanteCriterio {
  /** Prepara a descrição uma vez por linha; o nome já vem preparado em `TextoDaPessoa`. */
  paraLinha(descricao: string): AvaliadorDeTexto {
    const normalizada = normalizarDescricao(descricao);
    const palavras = new Set(normalizada.split(' '));
    const documentos = documentosNoTexto(normalizada);
    return (pessoa) => {
      if (pessoa === null) return NADA;
      const temDocumento = pessoa.documento !== null && documentos.has(pessoa.documento);
      return temDocumento ? COMPLETO : pontosDoNome(palavras, pessoa.palavras);
    };
  }
}
