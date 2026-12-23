import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import type {
  PessoaNaEmpresa,
  VinculosDaEmpresaService,
} from '../../equipe/services/vinculos-da-empresa.service.js';
import type { NotificacoesService } from '../../notificacoes/services/notificacoes.service.js';
import type {
  CentralDeAprovacoesRepository,
  SolicitacaoParaAvisos,
} from '../repositories/central-de-aprovacoes.repository.js';
import type { ChaveDaSolicitacao } from '../repositories/solicitacoes.repository.js';
import { emDecisao, PERMISSAO_DE_APROVAR } from '../services/situacao-da-solicitacao.js';
import type {
  AcaoDoGatilho,
  AvisoDeAprovacao,
  ContextoDoAviso,
  Gatilho,
  PendenteEmDecisao,
  PessoaDoAviso,
} from './aviso-de-aprovacao.js';
import { gatilhoDo } from './gatilho-do-evento.js';

/** Os avisos de cada ação, na ordem em que se gravam; ação fora do mapa não avisa ninguém. */
export type AvisosPorAcao = ReadonlyMap<AcaoDoGatilho, readonly AvisoDeAprovacao[]>;

export interface DependenciasDosAvisos {
  readonly banco: Banco;
  readonly central: Pick<CentralDeAprovacoesRepository, 'paraAvisos'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'naEmpresa'>;
  readonly notificacoes: Pick<NotificacoesService, 'notificar'>;
  readonly avisos: AvisosPorAcao;
}

const PERMISSAO_DE_VER = 'titulos.ver';

/** Havendo pendente, o módulo vale mesmo com a assinatura vencida (D64 e): o cálculo o usa ligado. */
const MODULOS = ModulosAtivos.semAssinatura().com('aprovacoes');

function pendenteDe(lida: SolicitacaoParaAvisos): PendenteEmDecisao | null {
  const { status } = lida.solicitacao;
  return status === 'pendente' ? { ...emDecisao(lida), status } : null;
}

function pessoaDe(pessoa: PessoaNaEmpresa): PessoaDoAviso {
  return { usuarioId: pessoa.usuarioId, podeVer: pessoa.pode(PERMISSAO_DE_VER) };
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
    await this.deps.banco.comSistema(async (tx) => {
      const contexto = await this.contexto(tx, { organizacaoId, id }, gatilho);
      for (const aviso of avisos) await this.gravar(tx, organizacaoId, aviso.montar(contexto));
    });
  }

  private async contexto(tx: Tx, chave: ChaveDaSolicitacao, gatilho: Gatilho): Promise<ContextoDoAviso> {
    const { organizacaoId } = chave;
    const lida = await this.deps.central.paraAvisos(tx, chave);
    if (lida === null) {
      throw new ErroPermanenteDoEvento('SolicitacaoForaDaEmpresa', 'aprovacao: solicitação de outra empresa');
    }
    const { descricao, criadorId } = lida.titulo;
    const pessoas = await this.deps.vinculos.naEmpresa(tx, { organizacaoId, modulos: MODULOS });
    return {
      gatilho,
      solicitacaoId: chave.id,
      titulo: { id: lida.solicitacao.tituloId, descricao },
      emDecisao: pendenteDe(lida),
      aprovadores: pessoas.filter((pessoa) => pessoa.pode(PERMISSAO_DE_APROVAR)),
      administradores: pessoas
        .filter(({ administrador }) => administrador)
        .map((pessoa) => ({
          ...pessoaDe(pessoa),
          veriaSeReativado: pessoa.poderiaSeReativado(PERMISSAO_DE_VER),
        })),
      criador: pessoas.filter(({ usuarioId }) => usuarioId === criadorId).map(pessoaDe)[0] ?? null,
    };
  }

  private async gravar(
    tx: Tx,
    organizacaoId: string,
    pronto: ReturnType<AvisoDeAprovacao['montar']>,
  ): Promise<void> {
    if (pronto === null || pronto.usuarioIds.length === 0) return;
    const { usuarioIds, aviso } = pronto;
    await this.deps.notificacoes.notificar(tx, { organizacaoId, usuarioIds }, aviso);
  }
}
