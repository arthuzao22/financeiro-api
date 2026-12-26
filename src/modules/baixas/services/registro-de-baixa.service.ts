import type { Logger } from '../../../infra/logger.js';
import type { TituloDto } from '../../titulos/mappers/titulo.mapper.js';
import type { BaixaRegistradaDto } from '../mappers/baixa.mapper.js';
import type { NucleoDaBaixa } from './nucleo-da-baixa.js';
import type { PedidoDeBaixa } from './pedido-de-baixa.js';
import { comoPedidoDeBaixas } from './pedido-de-baixas.js';
import {
  REPETIDOS_DO_LIVRO,
  traduzindoRecusasDoLivro,
} from '../../movimentacoes/services/recusas-do-livro.js';

export interface DependenciasDoRegistroDeBaixa {
  /** O da `FachadaDeUmaParcela`. */
  readonly nucleo: Pick<NucleoDaBaixa<TituloDto, BaixaRegistradaDto>, 'registrar'>;
  readonly logger: Pick<Logger, 'warn'>;
}

/** Pagar ou receber uma parcela (`POST /titulos/:id/baixas`, S6.4b e S6.5): o núcleo com um item só. */
export class RegistroDeBaixaService {
  constructor(private readonly deps: DependenciasDoRegistroDeBaixa) {}

  async registrar(pedido: PedidoDeBaixa): Promise<BaixaRegistradaDto> {
    const { nucleo, logger } = this.deps;
    const alvo = { tituloIds: [pedido.tituloId] };
    return traduzindoRecusasDoLivro({ logger, repetidos: REPETIDOS_DO_LIVRO, alvo }, async () =>
      nucleo.registrar(comoPedidoDeBaixas(pedido)),
    );
  }
}
