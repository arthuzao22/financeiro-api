import type { Aprovador } from '../../../domain/aprovacoes/nivel.js';
import type {
  AcaoDaSolicitacao,
  StatusDaSolicitacao,
} from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { SolicitacaoEmDecisao } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import type { Aviso } from '../../notificacoes/services/notificacoes.service.js';
import type { MotivoDaSolicitacao } from '../repositories/solicitacoes.repository.js';

/** `aberta` (abrir não é transição), `conferida` (o job diário, sem evento) ou a ação da máquina. */
export type AcaoDoGatilho = 'aberta' | 'conferida' | AcaoDaSolicitacao;

/** O que o evento conta: o que houve com a solicitação e, na abertura, por quê e por quem. */
export interface Gatilho {
  readonly acao: AcaoDoGatilho;
  readonly motivo: MotivoDaSolicitacao | null;
  readonly autorId: string | null;
}

/** Alguém com vínculo na empresa e se vê títulos agora. */
export interface PessoaDoAviso {
  readonly usuarioId: string;
  readonly podeVer: boolean;
}

/** Quem é administrador da empresa e se veria títulos ao ter o vínculo reativado. */
export interface AdministradorDoAviso extends PessoaDoAviso {
  readonly veriaSeReativado: boolean;
}

/** A solicitação e as pessoas como estão na hora da entrega. */
export interface ContextoDoAviso {
  readonly gatilho: Gatilho;
  readonly solicitacaoId: string;
  readonly titulo: { readonly id: string; readonly descricao: string };
  /** Como o texto cita o que se aprova: `"X"` no título, `parcela 2 do título "X"` no excesso. */
  readonly alvo: string;
  /** `null` quando não está mais pendente: não há o que decidir. */
  readonly emDecisao: PendenteEmDecisao | null;
  /** Vínculo e conta ativos e `titulos.aprovar`. O motor não confere isso: só estes podem chegar a ele. */
  readonly aprovadores: readonly Aprovador[];
  readonly administradores: readonly AdministradorDoAviso[];
  /** Quem criou o título; `null` se não tem mais vínculo com a empresa. */
  readonly criador: PessoaDoAviso | null;
  /** Quem fez o último pedido de excesso; `null` na do título ou se não tem mais vínculo com a empresa. */
  readonly solicitante: PessoaDoAviso | null;
  /** O teto do excesso já não vale: o título mudou depois da aprovação. Sempre `false` na do título. */
  readonly tetoDerrubado: boolean;
}

export type PendenteEmDecisao = SolicitacaoEmDecisao & {
  readonly status: Extract<StatusDaSolicitacao, 'pendente'>;
};

export interface AvisoPronto {
  readonly usuarioIds: readonly string[];
  readonly aviso: Aviso;
}

/** Um tipo de aviso: decide se cabe, para quem vai e o que diz. Puro: não lê nem grava. */
export interface AvisoDeAprovacao {
  /** `null` quando não cabe. A lista de pessoas pode sair vazia: ninguém é avisado. */
  montar(contexto: ContextoDoAviso): AvisoPronto | null;
}

/** O aviso leva ao título e à solicitação, só por id. */
export function idsDoAviso({ titulo, solicitacaoId }: ContextoDoAviso): Readonly<Record<string, string>> {
  return { tituloId: titulo.id, solicitacaoId };
}

/** Um aviso por nível da solicitação: o mesmo nível nunca avisa duas vezes. */
export function chaveDoNivel({ solicitacaoId }: ContextoDoAviso, nivel: number): string {
  return `${solicitacaoId}:n${String(nivel)}`;
}
