import { nomeNoAviso } from '../../../shared/texto/nome-no-aviso.js';
import type { AcaoNaRegra } from './eventos-de-aprovacoes.js';
import type { TextoDoAviso } from './texto-dos-avisos.js';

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
  return { titulo: `Regra de aprovação ${nomeNoAviso(nome)} ${acao}`, corpo: CORPO[acao] };
}
