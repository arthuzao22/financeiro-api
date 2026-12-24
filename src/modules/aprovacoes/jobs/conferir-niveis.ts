import { assuntoDe, type AssuntoDaSolicitacao } from '../../../domain/aprovacoes/assunto-da-solicitacao.js';
import type { Banco } from '../../../infra/db/banco.js';
import type { AvisoDeAprovacao, Gatilho } from '../eventos/aviso-de-aprovacao.js';
import type { GravadorDeAvisos } from '../eventos/gravador-de-avisos.js';
import type { LembretesRepository } from '../repositories/lembretes.repository.js';
import type { ChaveDaSolicitacao } from '../repositories/solicitacoes.repository.js';

export interface DependenciasDaConferencia {
  readonly banco: Banco;
  readonly lembretes: Pick<LembretesRepository, 'pendentesDa'>;
  readonly gravador: GravadorDeAvisos;
  /** `aprovacao_sem_aprovador` de cada assunto, o mesmo do destino do outbox. */
  readonly semAprovador: Readonly<Record<AssuntoDaSolicitacao, AvisoDeAprovacao>>;
}

const GATILHO: Gatilho = { acao: 'conferida', motivo: null, autorId: null };

/**
 * Suspender alguém, trocar o papel ou tirar a permissão não gera evento de aprovação: a conferência diária
 * acha o nível que ficou sem quem aprove (D66 m). A chave é a da S5.6c: nível já avisado não repete.
 */
export class ConferirNiveis {
  constructor(private readonly deps: DependenciasDaConferencia) {}

  async pendentes(organizacaoId: string): Promise<ChaveDaSolicitacao[]> {
    const { banco, lembretes } = this.deps;
    const ids = await banco.comSistema(async (tx) => lembretes.pendentesDa(tx, organizacaoId));
    return ids.map((id) => ({ organizacaoId, id }));
  }

  /**
   * Uma transação por solicitação, com as pessoas de agora: um aviso falso gastaria a chave do nível. A
   * decidida nesse meio-tempo não gera aviso.
   */
  async solicitacao(chave: ChaveDaSolicitacao): Promise<void> {
    const { banco, gravador, semAprovador } = this.deps;
    const { organizacaoId } = chave;
    await banco.comSistema(async (tx) => {
      const lida = await gravador.ler(tx, chave);
      if (lida === null) return;
      const pessoas = await gravador.pessoas(tx, organizacaoId);
      const aviso = semAprovador[assuntoDe(lida.solicitacao)];
      await gravador.gravar(tx, { organizacaoId, lida, pessoas, gatilho: GATILHO }, [aviso]);
    });
  }
}
