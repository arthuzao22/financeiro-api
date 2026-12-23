import type { Banco } from '../../../infra/db/banco.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import type { AcaoDoGatilho, AvisoDeAprovacao } from './aviso-de-aprovacao.js';
import { gatilhoDo } from './gatilho-do-evento.js';
import type { GravadorDeAvisos } from './gravador-de-avisos.js';

/** Os avisos de cada ação, na ordem em que se gravam; ação fora do mapa não avisa ninguém. */
export type AvisosPorAcao = ReadonlyMap<AcaoDoGatilho, readonly AvisoDeAprovacao[]>;

export interface DependenciasDosAvisos {
  readonly banco: Banco;
  readonly gravador: GravadorDeAvisos;
  readonly avisos: AvisosPorAcao;
}

/**
 * Destino do outbox para `aprovacao.aberta` e `aprovacao.status_alterado` (S5.6c, S5.6d; D61 g, D65 f, D66):
 * avisa quem precisa agir na solicitação, como ela está na hora da entrega, e quem criou o título, no fim.
 * - `comSistema` enxerga todas as empresas: a empresa é sempre a do evento, e a solicitação e os vínculos são
 *   lidos filtrando por ela. Sem empresa, ou com solicitação de outra: erro permanente, que alerta.
 * - Evento atrasado: avisa o nível atual, não o que ele tinha; o evento seguinte cai na mesma chave.
 * - Os avisos de um evento saem juntos, numa transação. Entregue duas vezes, a chave barra a segunda.
 */
export class AvisarAprovacoes implements DestinoDeEventos {
  constructor(private readonly deps: DependenciasDosAvisos) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const gatilho = gatilhoDo(evento);
    const { organizacaoId, agregadoId: id } = evento;
    if (organizacaoId === null) {
      throw new ErroPermanenteDoEvento('EventoSemEmpresa', `${evento.tipo} sem empresa`);
    }
    const avisos = this.deps.avisos.get(gatilho.acao) ?? [];
    if (avisos.length === 0) return;
    const { banco, gravador } = this.deps;
    await banco.comSistema(async (tx) => {
      const lida = await gravador.ler(tx, { organizacaoId, id });
      if (lida === null) {
        throw new ErroPermanenteDoEvento(
          'SolicitacaoForaDaEmpresa',
          'aprovacao: solicitação de outra empresa',
        );
      }
      const pessoas = await gravador.pessoas(tx, organizacaoId);
      await gravador.gravar(tx, { organizacaoId, lida, pessoas, gatilho }, avisos);
    });
  }
}
