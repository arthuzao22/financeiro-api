import { normalizarDescricao } from '../../extratos/normalizador-de-descricao.js';
import type { PessoaDaCandidata } from '../candidata.js';

const PALAVRAS_IGNORADAS: ReadonlySet<string> = new Set([
  'LTDA',
  'ME',
  'SA',
  'EPP',
  'EIRELI',
  'E',
  'DE',
  'DA',
  'DO',
  'DAS',
  'DOS',
]);

/** O que se procura na descrição do extrato, preparado uma vez por pessoa. */
export interface TextoDaPessoa {
  readonly documento: string | null;
  /** As palavras do nome que contam, sem repetir. */
  readonly palavras: readonly string[];
}

/** "S/A" e "S.A." chegam da normalização como "S A". */
function palavrasDoNome(nome: string): readonly string[] {
  const palavras = normalizarDescricao(nome).replace(/ S A$/, '').split(' ');
  return [...new Set(palavras)].filter((palavra) => palavra !== '' && !PALAVRAS_IGNORADAS.has(palavra));
}

/** A mesma pessoa em várias candidatas é preparada uma vez só. */
export class TextosDasPessoas {
  private readonly prontos = new Map<string, TextoDaPessoa>();

  da({ nome, documento }: PessoaDaCandidata): TextoDaPessoa {
    const chave = `${documento?.valor ?? ''}|${nome}`;
    const pronto = this.prontos.get(chave);
    if (pronto !== undefined) return pronto;
    const novo = { documento: documento?.valor ?? null, palavras: palavrasDoNome(nome) };
    this.prontos.set(chave, novo);
    return novo;
  }
}
