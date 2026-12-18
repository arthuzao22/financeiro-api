import { ErroRegra } from '../../../shared/errors/index.js';
import type { Regra } from '../../../shared/validators/regra.js';
import type { ReferenciasDoTituloRepository } from '../repositories/referencias-do-titulo.repository.js';
import { ausentes, type ContextoDasReferencias } from './contexto-das-referencias.js';

/**
 * D52 (f): toda categoria do rateio é da empresa (`categoria_inexistente`), ativa
 * (`categoria_inativa`) e analítica (`categoria_sintetica`); 422 com `detalhes.categoriaIds`.
 * Natureza × tipo do título é livre (D52 c). Trava as categorias `FOR SHARE`, por id.
 */
export class CategoriasAnaliticasAtivasRegra implements Regra<ContextoDasReferencias> {
  constructor(private readonly referencias: ReferenciasDoTituloRepository) {}

  async verificar(contexto: ContextoDasReferencias): Promise<void> {
    const { tx, organizacaoId, categoriaIds } = contexto;
    if (categoriaIds.length === 0) return;
    const lidas = await this.referencias.categorias(tx, { organizacaoId, ids: categoriaIds });
    const inexistentes = ausentes(categoriaIds, lidas);
    if (inexistentes.length > 0) throw new ErroRegra('categoria_inexistente', { categoriaIds: inexistentes });
    const inativas = lidas.filter((categoria) => !categoria.ativo).map((categoria) => categoria.id);
    if (inativas.length > 0) throw new ErroRegra('categoria_inativa', { categoriaIds: inativas });
    const sinteticas = lidas.filter((categoria) => !categoria.analitica).map((categoria) => categoria.id);
    if (sinteticas.length > 0) throw new ErroRegra('categoria_sintetica', { categoriaIds: sinteticas });
  }
}
