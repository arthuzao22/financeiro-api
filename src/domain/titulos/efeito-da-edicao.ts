import type { StatusDoTitulo } from './titulo.maquina.js';

/** O que a edição sensível faz com a aprovação do título, além de gravar os campos (D60, D61, D64). */
export interface EfeitoDaEdicao {
  /** Como a solicitação pendente se encerra, antes de o título mudar. */
  readonly encerrar: 'substituir' | 'dispensar' | null;
  /** Abre outra solicitação no 1º nível, motivo `alteracao`, depois de o título mudar. */
  readonly abrir: boolean;
  /** Ação do título, por último. */
  readonly transicao: 'voltar_para_aprovacao' | 'dispensar_aprovacao' | null;
}

export const SEM_EFEITO: EfeitoDaEdicao = { encerrar: null, abrir: false, transicao: null };

interface EfeitosDoStatus {
  readonly semRegra: EfeitoDaEdicao;
  readonly comRegra: EfeitoDaEdicao;
}

/**
 * Só os status em que a edição sensível consulta as regras. O `rejeitado` continua rejeitado: a regra
 * é escolhida no reenvio (RN-12).
 */
const EFEITOS: Readonly<Partial<Record<StatusDoTitulo, EfeitosDoStatus>>> = {
  aberto: {
    semRegra: SEM_EFEITO,
    comRegra: { encerrar: null, abrir: true, transicao: 'voltar_para_aprovacao' },
  },
  aguardando_aprovacao: {
    semRegra: { encerrar: 'dispensar', abrir: false, transicao: 'dispensar_aprovacao' },
    comRegra: { encerrar: 'substituir', abrir: true, transicao: null },
  },
};

export function edicaoConsultaAsRegras(status: StatusDoTitulo): boolean {
  return EFEITOS[status] !== undefined;
}

/** O efeito da edição sensível; `temRegra` = o título, como fica, cai em alguma regra de aprovação. */
export function efeitoDaEdicaoSensivel(status: StatusDoTitulo, temRegra: boolean): EfeitoDaEdicao {
  const efeitos = EFEITOS[status];
  if (efeitos === undefined) return SEM_EFEITO;
  return temRegra ? efeitos.comRegra : efeitos.semRegra;
}
