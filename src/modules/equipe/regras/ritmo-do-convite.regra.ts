import type { PoliticaDeRitmoDoConvite } from '../../../domain/equipe/politica-de-ritmo-do-convite.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroLimiteExcedido } from '../../../shared/errors/index.js';
import type { Regra } from '../../../shared/validators/regra.js';
import type { EquipeRepository } from '../repositories/equipe.repository.js';

export interface ContextoDoRitmo {
  readonly tx: Tx;
  readonly organizacaoId: string;
  /** Vínculo `convidado` que será reenviado; null num convite novo. */
  readonly reenvioDe: string | null;
}

/**
 * D32 (l): conta pela auditoria `equipe.convidar`/`equipe.reenviar_convite` da empresa, dentro
 * da transação (não depende do Valkey). Quem chama já travou a linha da empresa
 * (`travarEmpresaParaConvite`): dois convites simultâneos não passam juntos do teto. Excedeu:
 * 429 `limite_excedido` (`detalhes.motivo`: `convites_da_empresa` ou `reenvio_do_convite`).
 */
export class RitmoDoConviteRegra implements Regra<ContextoDoRitmo> {
  constructor(
    private readonly equipe: EquipeRepository,
    private readonly politica: PoliticaDeRitmoDoConvite,
  ) {}

  async verificar(contexto: ContextoDoRitmo): Promise<void> {
    const agora = new Date();
    await this.exigirRitmoDaEmpresa(contexto, agora);
    if (contexto.reenvioDe !== null) await this.exigirRitmoDoReenvio(contexto, contexto.reenvioDe, agora);
  }

  private async exigirRitmoDaEmpresa(contexto: ContextoDoRitmo, agora: Date): Promise<void> {
    const { tx, organizacaoId } = contexto;
    const { equipe, politica } = this;
    const naHora = await equipe.contarConvitesDaEmpresa(tx, {
      organizacaoId,
      desde: politica.inicioDaHora(agora),
    });
    const noDia = await equipe.contarConvitesDaEmpresa(tx, {
      organizacaoId,
      desde: politica.inicioDoDia(agora),
    });
    if (this.politica.empresaPodeConvidar({ naHora, noDia })) return;
    throw new ErroLimiteExcedido('limite_excedido', { motivo: 'convites_da_empresa' });
  }

  private async exigirRitmoDoReenvio(
    contexto: ContextoDoRitmo,
    vinculoId: string,
    agora: Date,
  ): Promise<void> {
    const { tx, organizacaoId } = contexto;
    const desde = this.politica.inicioDoDia(agora);
    const historico = await this.equipe.historicoDoConvite(tx, { organizacaoId, vinculoId, desde });
    const reenvios = { ultimoEm: historico.ultimoEm, noDia: historico.reenviosNaJanela };
    if (this.politica.podeReenviar(reenvios, agora)) return;
    throw new ErroLimiteExcedido('limite_excedido', { motivo: 'reenvio_do_convite' });
  }
}
