import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { DestinoDeEventos, EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { lerPayload } from '../../../infra/outbox/ler-payload.js';
import { nomeNoAviso } from '../../../shared/texto/nome-no-aviso.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { NotificacoesService } from '../../notificacoes/services/notificacoes.service.js';
import type { DestinosDaRegraRepository, NomesPorId } from '../repositories/destinos-da-regra.repository.js';
import type { Destino } from '../repositories/titulos-no-destino.repository.js';
import { EVENTO_ALCANCE_REDUZIDO, PayloadDoAlcanceReduzido } from './eventos-de-aprovacoes.js';
import type { TextoDoAviso } from './texto-dos-avisos.js';

export const TIPO_ALCANCE_REDUZIDO = 'alcance_da_regra_reduzido';

export interface DependenciasDoAvisoDeAlcance {
  readonly banco: Banco;
  readonly destinos: Pick<DestinosDaRegraRepository, 'categorias' | 'centros'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'administradoresComSuspensos'>;
  readonly notificacoes: Pick<NotificacoesService, 'notificar'>;
}

/** O que muda entre as duas árvores. */
interface Especie {
  readonly destino: Destino;
  readonly rotulo: string;
  readonly nomes: 'categorias' | 'centros';
}

interface Aviso extends PayloadDoAlcanceReduzido {
  readonly organizacaoId: string;
  readonly id: string;
  readonly especie: Especie;
  readonly nomes: NomesPorId;
}

const ESPECIES: ReadonlyMap<string, Especie> = new Map<string, Especie>([
  ['categoria', { destino: 'categoria', rotulo: 'Categoria', nomes: 'categorias' }],
  ['centro_custo', { destino: 'centro_custo', rotulo: 'Centro de custo', nomes: 'centros' }],
]);

const CORPO =
  'A mudança de lugar fez uma ou mais regras de aprovação deixarem de cobrir parte dos títulos: eles podem ' +
  'abrir sem aprovação. Se você não esperava esta mudança, confira o cadastro e as regras de aprovação.';

const texto = (rotulo: string, nome: string): TextoDoAviso => ({
  titulo: `${rotulo} ${nomeNoAviso(nome)} saiu do alcance de regra de aprovação`,
  corpo: CORPO,
});

/**
 * Destino do outbox para `regra_aprovacao.alcance_reduzido` (P-49, D68): avisa os outros administradores,
 * como na regra mudada (`AvisarRegraMudou`, D64 d). `comSistema` enxerga todas as empresas: a empresa é a
 * do evento e filtra tudo.
 */
export class AvisarAlcanceReduzido implements DestinoDeEventos {
  constructor(private readonly deps: DependenciasDoAvisoDeAlcance) {}

  async entregar(evento: EventoDoOutbox): Promise<void> {
    const payload = lerPayload(PayloadDoAlcanceReduzido, evento);
    const { organizacaoId, agregadoId: id } = evento;
    const especie = ESPECIES.get(evento.agregadoTipo);
    if (organizacaoId === null || especie === undefined) {
      throw new ErroPermanenteDoEvento('EventoInvalido', `${EVENTO_ALCANCE_REDUZIDO} sem empresa ou destino`);
    }
    await this.deps.banco.comSistema(async (tx) => {
      const nomes = await this.deps.destinos[especie.nomes](tx, { organizacaoId, ids: [id] });
      await this.avisar(tx, { organizacaoId, id, especie, nomes, ...payload });
    });
  }

  private async avisar(tx: Tx, aviso: Aviso): Promise<void> {
    const { organizacaoId, id, especie, autorId, versao } = aviso;
    const nome = aviso.nomes.get(id);
    if (nome === undefined) {
      throw new ErroPermanenteDoEvento(
        'DestinoForaDaEmpresa',
        `${EVENTO_ALCANCE_REDUZIDO}: de outra empresa`,
      );
    }
    const administradores = await this.deps.vinculos.administradoresComSuspensos(tx, organizacaoId);
    const usuarioIds = administradores.filter((usuarioId) => usuarioId !== autorId);
    if (usuarioIds.length === 0) return;
    const conteudo = {
      tipo: TIPO_ALCANCE_REDUZIDO,
      ...texto(especie.rotulo, nome),
      dados: { destino: especie.destino, destinoId: id },
      chave: `${id}:v${String(versao)}`,
    };
    await this.deps.notificacoes.notificar(tx, { organizacaoId, usuarioIds }, conteudo);
  }
}
