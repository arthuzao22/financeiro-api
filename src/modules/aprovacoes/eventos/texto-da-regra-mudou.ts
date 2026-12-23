import type { AcaoNaRegra } from './eventos-de-aprovacoes.js';

export interface TextoDoAviso {
  readonly titulo: string;
  readonly corpo: string;
}

const TAMANHO_MAXIMO_NOME = 80;
const RETICENCIAS = '…';
/** Controle (Cc), formatação invisível (Cf) e separadores de linha e parágrafo: viram espaço. */
const CONTROLE_OU_INVISIVEL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
const ESPACOS = /\s+/g;
/** Viram simples: o nome vai entre aspas duplas. */
const ASPAS_DUPLAS = /["“”]/g;

/** O nome da regra numa linha só, sem invisível e com até 80 caracteres (code points). */
function nomeNoAviso(nome: string): string {
  const limpo = nome
    .replace(CONTROLE_OU_INVISIVEL, ' ')
    .replace(ESPACOS, ' ')
    .replace(ASPAS_DUPLAS, "'")
    .trim();
  const letras = Array.from(limpo);
  if (letras.length <= TAMANHO_MAXIMO_NOME) return limpo;
  const inicio = letras.slice(0, TAMANHO_MAXIMO_NOME - 1).join('');
  return `${inicio.trimEnd()}${RETICENCIAS}`;
}

const CONFIRA = 'Se você não esperava esta mudança, confira as regras de aprovação da empresa.';

const OUTROS_DADOS = 'Outros dados dela também podem ter mudado.';

const CORPO: Readonly<Record<AcaoNaRegra, string>> = {
  criada: `Uma regra de aprovação foi criada na empresa. ${CONFIRA}`,
  alterada: `Os critérios, os aprovadores ou outros dados da regra mudaram. ${CONFIRA}`,
  ativada: `A regra passou a valer para títulos novos e para os que forem editados. ${OUTROS_DADOS} ${CONFIRA}`,
  desativada: `A regra deixou de valer para títulos novos e para os que forem editados. ${OUTROS_DADOS} ${CONFIRA}`,
};

/** O aviso aos administradores (P-44): o que houve e com qual regra, sem valor de faixa nem quem mudou. */
export function textoDaRegraMudou(acao: AcaoNaRegra, nome: string): TextoDoAviso {
  return { titulo: `Regra de aprovação "${nomeNoAviso(nome)}" ${acao}`, corpo: CORPO[acao] };
}
