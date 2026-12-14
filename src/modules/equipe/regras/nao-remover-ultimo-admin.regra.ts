import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { Regra } from '../../../shared/validators/regra.js';
import type { EquipeRepository, StatusDoMembro } from '../repositories/equipe.repository.js';
import type { Papel, PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';

/** O que decide se um vínculo é admin da empresa. */
export interface SituacaoDoMembro {
  readonly status: StatusDoMembro;
  readonly papel: Papel;
  readonly permissoesNegadas: readonly PermissaoDaEmpresa[];
}

export interface ContextoDoUltimoAdmin {
  readonly tx: Tx;
  readonly organizacaoId: string;
  readonly vinculoId: string;
  readonly antes: SituacaoDoMembro;
  readonly depois: SituacaoDoMembro;
}

/** Admin efetivo (D32 (b)): vínculo `ativo`, papel `admin_empresa`, sem `equipe.gerenciar` negada. */
export function ehAdminEfetivo(situacao: SituacaoDoMembro): boolean {
  return (
    situacao.status === 'ativo' &&
    situacao.papel === 'admin_empresa' &&
    !situacao.permissoesNegadas.includes('equipe.gerenciar')
  );
}

/**
 * A empresa nunca fica sem admin efetivo (D32 (b)): suspender, rebaixar o papel ou negar
 * `equipe.gerenciar` do último admin → 422 `ultimo_admin`. Só confere quando a mudança tira um
 * admin. Quem chama já travou os admins ativos da empresa (`travarAdminsAtivos`), então a
 * contagem não corre com outra ação simultânea.
 */
export class NaoRemoverUltimoAdminRegra implements Regra<ContextoDoUltimoAdmin> {
  constructor(private readonly equipe: EquipeRepository) {}

  async verificar(contexto: ContextoDoUltimoAdmin): Promise<void> {
    if (!ehAdminEfetivo(contexto.antes) || ehAdminEfetivo(contexto.depois)) return;
    const { tx, organizacaoId, vinculoId } = contexto;
    const outros = await this.equipe.contarOutrosAdmins(tx, { organizacaoId, id: vinculoId });
    if (outros === 0) throw new ErroRegra('ultimo_admin');
  }
}
