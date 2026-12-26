import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { lerPayload } from '../../../infra/outbox/ler-payload.js';
import { nomeNoAviso } from '../../../shared/texto/nome-no-aviso.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { NotificacoesService } from '../../notificacoes/services/notificacoes.service.js';
import type { ContasRepository } from '../repositories/contas.repository.js';
import {
  AGREGADO_DA_CONTA,
  EVENTO_CONTA_CRIADA,
  EVENTO_PRIMEIRA_TRANSFERENCIA,
  PayloadDaConta,
} from './eventos-da-conta.js';

export interface DependenciasDoAvisoDeConta {
  readonly banco: Pick<Banco, 'comSistema'>;
  readonly contas: Pick<ContasRepository, 'obter'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'administradoresComSuspensos'>;
  readonly notificacoes: Pick<NotificacoesService, 'notificar'>;
}

/** O que muda entre os dois avisos. */
interface Modelo {
  /** Tipo da notificação (o painel escolhe o ícone e o link por ele). */
  readonly tipo: string;
  readonly titulo: (nome: string) => string;
}

interface Aviso extends PayloadDaConta {
  readonly organizacaoId: string;
  readonly contaId: string;
  readonly modelo: Modelo;
}

const MODELOS: ReadonlyMap<string, Modelo> = new Map<string, Modelo>([
  [EVENTO_CONTA_CRIADA, { tipo: 'conta_criada', titulo: (nome) => `Conta nova: ${nome}` }],
  [
    EVENTO_PRIMEIRA_TRANSFERENCIA,
    {
      tipo: 'conta_primeira_transferencia',
      titulo: (nome) => `Conta ${nome} recebeu a primeira transferência`,
    },
  ],
]);

const CORPO = 'Se você não esperava, confira a conta e o extrato dela.';

/**
 * Destino do outbox para a conta nova e a primeira transferência que ela recebe (S6.F4, D88): avisa os outros
 * administradores, inclusive o suspenso, como na regra mudada (`AvisarRegraMudou`, D64 d). Administrador
 * único que fez a ação: ninguém é avisado, fica a auditoria. O texto leva só o nome da conta: nunca valor,
 * dado bancário nem quem agiu. `comSistema` enxerga todas as empresas: a empresa é a do evento e filtra tudo.
 */
export class AvisarSobreConta implements DestinoDeEventos {
  constructor(private readonly deps: DependenciasDoAvisoDeConta) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const { autorId } = lerPayload(PayloadDaConta, evento);
    const { organizacaoId, agregadoId: contaId, tipo } = evento;
    const modelo = MODELOS.get(tipo);
    if (organizacaoId === null || modelo === undefined || evento.agregadoTipo !== AGREGADO_DA_CONTA) {
      throw new ErroPermanenteDoEvento('EventoInvalido', `${tipo}: sem empresa, ou não é de conta`);
    }
    await this.deps.banco.comSistema(async (tx) =>
      this.avisar(tx, { organizacaoId, contaId, autorId, modelo }),
    );
  }

  /** A chave é a conta: cada aviso sai uma vez na vida dela, mesmo com o evento entregue de novo. */
  private async avisar(tx: Tx, { organizacaoId, contaId, autorId, modelo }: Aviso): Promise<void> {
    const conta = await this.deps.contas.obter(tx, { organizacaoId, id: contaId });
    if (conta === null) {
      throw new ErroPermanenteDoEvento('ContaForaDaEmpresa', `${modelo.tipo}: conta de outra empresa`);
    }
    const administradores = await this.deps.vinculos.administradoresComSuspensos(tx, organizacaoId);
    const usuarioIds = administradores.filter((usuarioId) => usuarioId !== autorId);
    if (usuarioIds.length === 0) return;
    const titulo = modelo.titulo(nomeNoAviso(conta.campos.nome));
    const aviso = { tipo: modelo.tipo, titulo, corpo: CORPO, dados: { contaId }, chave: contaId };
    await this.deps.notificacoes.notificar(tx, { organizacaoId, usuarioIds }, aviso);
  }
}
