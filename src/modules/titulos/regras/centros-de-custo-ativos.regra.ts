import { ErroRegra } from '../../../shared/errors/index.js';
import type { Regra } from '../../../shared/validators/regra.js';
import type { ReferenciasDoTituloRepository } from '../repositories/referencias-do-titulo.repository.js';
import { ausentes, type ContextoDasReferencias } from './contexto-das-referencias.js';

/**
 * D52 (f): todo centro de custo do rateio é da empresa (`centro_custo_inexistente`) e ativo
 * (`centro_custo_inativo`); 422 com `detalhes.centroDeCustoIds`. Trava `FOR SHARE`, por id.
 */
export class CentrosDeCustoAtivosRegra implements Regra<ContextoDasReferencias> {
  constructor(private readonly referencias: ReferenciasDoTituloRepository) {}

  async verificar(contexto: ContextoDasReferencias): Promise<void> {
    const { tx, organizacaoId, centroIds } = contexto;
    if (centroIds.length === 0) return;
    const lidos = await this.referencias.centros(tx, { organizacaoId, ids: centroIds });
    const inexistentes = ausentes(centroIds, lidos);
    if (inexistentes.length > 0) {
      throw new ErroRegra('centro_custo_inexistente', { centroDeCustoIds: inexistentes });
    }
    const inativos = lidos.filter((centro) => !centro.ativo).map((centro) => centro.id);
    if (inativos.length > 0) throw new ErroRegra('centro_custo_inativo', { centroDeCustoIds: inativos });
  }
}
