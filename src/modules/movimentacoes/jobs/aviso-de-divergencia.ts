import { fimDaSemana } from '../../../domain/titulos/janela-da-agenda.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { uuidDaChave } from '../../../infra/ids/uuid-de-chave.js';
import type { NotificacoesService } from '../../notificacoes/services/notificacoes.service.js';
import type { ContaDivergente } from '../repositories/conferencia-de-saldos.repository.js';

/** Tipo da notificação gravada para cada admin da plataforma. */
export const TIPO_SALDO_DIVERGENTE = 'saldo_divergente';

/** Quem recebe o aviso; a composição injeta quem responde. */
export interface AdminsDaPlataforma {
  /** Os ids dos ativos (`comSistema`). */
  adminsDaPlataforma(tx: Tx): Promise<string[]>;
}

/** O que a conferência de um dia achou numa empresa (ao menos uma conta). */
export interface Divergencia {
  readonly organizacaoId: string;
  readonly contas: readonly ContaDivergente[];
  readonly hoje: DataDeNegocio;
}

export interface DependenciasDoAviso {
  readonly admins: AdminsDaPlataforma;
  readonly notificacoes: Pick<NotificacoesService, 'avisarSemEmpresa'>;
}

/**
 * A mesma na semana (de segunda a domingo) enquanto as contas e as diferenças forem as mesmas, em qualquer
 * ordem: lançamento novo não muda a diferença (D86 c). O hash não mostra os valores.
 */
export function chaveDaDivergencia({ organizacaoId, contas, hoje }: Divergencia): string {
  const pares = contas.map(({ contaId, diferenca }) => `${contaId}:${diferenca}`).sort();
  return uuidDaChave([organizacaoId, fimDaSemana(hoje).paraTexto(), ...pares].join('|'));
}

/** O aviso aos admins da plataforma (D86 b), só com ids e a quantidade de contas (D86 d). */
export class AvisoDeDivergencia {
  constructor(private readonly deps: DependenciasDoAviso) {}

  /**
   * Na transação de quem chama. Devolve se cabe o alerta: o aviso é novo, ou não há admin para recebê-lo (sem
   * isso, ninguém saberia).
   */
  async gravar(tx: Tx, divergencia: Divergencia): Promise<boolean> {
    const { admins, notificacoes } = this.deps;
    const usuarioIds = await admins.adminsDaPlataforma(tx);
    if (usuarioIds.length === 0) return true;
    const { organizacaoId, contas } = divergencia;
    const gravadas = await notificacoes.avisarSemEmpresa(tx, {
      usuarioIds,
      tipo: TIPO_SALDO_DIVERGENTE,
      titulo: 'Saldo de conta diferente do livro',
      corpo: 'A conferência diária achou conta com saldo diferente do livro. Nada foi corrigido.',
      dados: { organizacaoId, quantidade: String(contas.length) },
      chave: chaveDaDivergencia(divergencia),
    });
    return gravadas > 0;
  }
}
