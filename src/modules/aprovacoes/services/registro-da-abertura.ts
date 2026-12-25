import { maquinaDaSolicitacaoDeAprovacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { PublicadorDeEventos } from '../../../infra/transicoes/portas.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { EVENTO_APROVACAO_ABERTA, type PayloadDaAprovacaoAberta } from '../eventos/eventos-de-aprovacoes.js';
import type { MotivoDaSolicitacao } from '../repositories/solicitacoes.repository.js';

export interface DependenciasDoRegistroDaAbertura {
  readonly auditor: Pick<Auditor, 'registrar'>;
  readonly outbox: Pick<PublicadorDeEventos<Tx>, 'publicar'>;
}

/** A solicitação que acabou de ser gravada, `pendente`. */
export interface SolicitacaoAberta {
  readonly id: string;
  readonly numero: number;
  readonly tituloId: string;
  readonly motivo: MotivoDaSolicitacao;
  readonly regra: { readonly id: string; readonly nome: string };
  readonly ator: Ator;
  readonly requisicao: OrigemRequisicao;
  /** O que mais vai em `depois` da auditoria. */
  readonly detalhes?: Readonly<Record<string, DadoAuditado>>;
}

/**
 * Audita `aprovacao.abrir` e publica `aprovacao.aberta`, que avisa quem aprova (S5.6c), na transação que
 * gravou a solicitação: abrir não é transição, o executor não faz isso.
 */
export class RegistroDaAbertura {
  constructor(private readonly deps: DependenciasDoRegistroDaAbertura) {}

  async registrar(tx: Tx, aberta: SolicitacaoAberta): Promise<void> {
    const { id, numero, tituloId, motivo, regra, ator, detalhes } = aberta;
    const { organizacaoId, usuarioId } = ator;
    await this.deps.auditor.registrar(tx, {
      organizacaoId,
      usuarioId,
      acao: 'aprovacao.abrir',
      entidadeTipo: maquinaDaSolicitacaoDeAprovacao.nome,
      entidadeId: id,
      depois: { tituloId, numero, motivo, regraId: regra.id, regraNome: regra.nome, ...detalhes },
      origem: aberta.requisicao,
    });
    const payload: PayloadDaAprovacaoAberta = { motivo, autorId: usuarioId };
    await this.deps.outbox.publicar(tx, {
      organizacaoId,
      tipo: EVENTO_APROVACAO_ABERTA,
      agregadoTipo: maquinaDaSolicitacaoDeAprovacao.nome,
      agregadoId: id,
      payload,
    });
  }
}
