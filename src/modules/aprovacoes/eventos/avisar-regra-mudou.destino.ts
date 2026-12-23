import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { lerPayload } from '../../../infra/outbox/ler-payload.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { NotificacoesService } from '../../notificacoes/services/notificacoes.service.js';
import type { RegrasDeAprovacaoRepository } from '../repositories/regras-de-aprovacao.repository.js';
import { PayloadDaRegraMudou } from './eventos-de-aprovacoes.js';
import { textoDaRegraMudou } from './texto-da-regra-mudou.js';

/** Tipo da notificação (o painel escolhe o ícone e o link por ele). */
export const TIPO_REGRA_ALTERADA = 'regra_de_aprovacao_alterada';

export interface DependenciasDoAvisoDeRegra {
  readonly banco: Banco;
  readonly regras: Pick<RegrasDeAprovacaoRepository, 'obter'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'administradoresComSuspensos'>;
  readonly notificacoes: Pick<NotificacoesService, 'notificar'>;
}

/** A mudança já validada, com a empresa e a regra do evento. */
interface Mudanca extends PayloadDaRegraMudou {
  readonly organizacaoId: string;
  readonly regraId: string;
}

/**
 * Destino do outbox para `regra_aprovacao.mudou` (S5.6b, D64 d, P-44): avisa os outros administradores.
 * - `comSistema` enxerga todas as empresas: a empresa é sempre a do evento, e a regra e os vínculos são
 *   lidos filtrando por ela. Sem empresa, ou com regra que não é dela: erro permanente, que alerta.
 * - Para quem, na hora da entrega: papel `admin_empresa`, inclusive o suspenso, menos o autor.
 *   Administrador único que mudou a regra: ninguém é avisado, fica a auditoria.
 * - A chave é a versão da regra: o mesmo evento entregue duas vezes grava uma vez.
 */
export class AvisarRegraMudou implements DestinoDeEventos {
  constructor(private readonly deps: DependenciasDoAvisoDeRegra) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const payload = lerPayload(PayloadDaRegraMudou, evento);
    const { organizacaoId, agregadoId: regraId } = evento;
    if (organizacaoId === null) {
      throw new ErroPermanenteDoEvento('EventoSemEmpresa', 'regra_aprovacao.mudou sem empresa');
    }
    const mudanca = { ...payload, organizacaoId, regraId };
    await this.deps.banco.comSistema(async (tx) => this.avisar(tx, mudanca));
  }

  private async avisar(tx: Tx, mudanca: Mudanca): Promise<void> {
    const { organizacaoId, regraId, acao, autorId, versao } = mudanca;
    const regra = await this.deps.regras.obter(tx, { organizacaoId, id: regraId });
    if (regra === null) {
      throw new ErroPermanenteDoEvento('RegraForaDaEmpresa', 'regra_aprovacao.mudou: regra de outra empresa');
    }
    const administradores = await this.deps.vinculos.administradoresComSuspensos(tx, organizacaoId);
    const usuarioIds = administradores.filter((id) => id !== autorId);
    if (usuarioIds.length === 0) return;
    await this.deps.notificacoes.notificar(
      tx,
      { organizacaoId, usuarioIds },
      {
        tipo: TIPO_REGRA_ALTERADA,
        ...textoDaRegraMudou(acao, regra.nome),
        dados: { regraId, acao },
        chave: `${regraId}:v${String(versao)}`,
      },
    );
  }
}
