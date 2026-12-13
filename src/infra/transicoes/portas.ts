import type { Prisma } from '../db/generated/client.js';
import type { OrigemRequisicao } from '../../shared/http/origem.js';
import type { AlvoTransicao, CamposExtras } from './tabelas-com-estado.js';

/**
 * Portas do ExecutorDeTransicao. `X` é a transação (`Tx` em produção; os testes de unidade usam
 * um objeto qualquer). As implementações reais são o `EstadoRepository` (aqui), o `Auditor`
 * (`infra/auditoria`, S0.9) e o `OutboxPublisher` (`infra/outbox`, S0.9). Auditoria e outbox
 * gravam sem RETURNING: o RLS aplica a política de SELECT ao RETURNING.
 */

export interface StatusAtual {
  readonly status: string;
  readonly organizacaoId: string;
  readonly versao: number;
}

export interface MudancaDeStatus {
  readonly de: string;
  readonly para: string;
  /** Versão lida: o UPDATE só acontece se a linha ainda estiver nela (trava otimista). */
  readonly versao: number;
  /** Colunas extras do mesmo UPDATE (validadas contra a lista fechada da tabela). */
  readonly campos: CamposExtras;
}

export interface RepositorioDeEstado<X, T extends string> {
  /** Lança `ErroNaoEncontrado` se a linha não existe (ou é de outra empresa: o RLS esconde). */
  lerStatus(tx: X, alvo: AlvoTransicao<T>): Promise<StatusAtual>;
  /** Lança `ErroConflito('estado_alterado')` se status ou versão mudaram desde a leitura. */
  mudarStatus(tx: X, alvo: AlvoTransicao<T>, mudanca: MudancaDeStatus): Promise<void>;
}

/** Valor que cabe em `antes`/`depois` (jsonb). */
export type DadoAuditado =
  string | number | boolean | null | readonly DadoAuditado[] | { readonly [chave: string]: DadoAuditado };

/** Linha de `auditoria_logs` (mesma forma do `RegistroDeAuditoria` do ZGo). */
export interface RegistroDeAuditoria {
  /** Organização afetada (null em ações só da plataforma). */
  readonly organizacaoId: string | null;
  /** Quem fez (null para o sistema). */
  readonly usuarioId: string | null;
  /** Verbo estável do catálogo (docs/02 §9), ex.: 'titulo.cancelar'. */
  readonly acao: string;
  readonly entidadeTipo: string;
  readonly entidadeId: string | null;
  readonly antes?: Readonly<Record<string, DadoAuditado>>;
  readonly depois?: Readonly<Record<string, DadoAuditado>>;
  /** Admin da plataforma vendo ou mexendo em dado de um tenant. */
  readonly acessoExcepcional?: boolean;
  readonly origem: OrigemRequisicao | null;
}

export interface RegistradorDeAuditoria<X> {
  registrar(tx: X, registro: RegistroDeAuditoria): Promise<void>;
}

/** Linha de `eventos_outbox`; o worker publica depois do COMMIT. */
export interface EventoDeDominio {
  /** Null em evento de identidade, sem empresa (ex.: pedido de redefinição de senha). */
  readonly organizacaoId: string | null;
  readonly tipo: string;
  readonly agregadoTipo: string;
  readonly agregadoId: string;
  readonly payload: Prisma.InputJsonObject;
}

export interface PublicadorDeEventos<X> {
  publicar(tx: X, evento: EventoDeDominio): Promise<void>;
}
