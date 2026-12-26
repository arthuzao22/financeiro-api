import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Logger } from '../../../infra/logger.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { BaixaMultiplaDto, TitulosBaixados } from '../mappers/baixa-multipla.mapper.js';
import type { EntradaBaixaMultipla } from '../validators/baixa-multipla.validator.js';
import type { NucleoDaBaixa } from './nucleo-da-baixa.js';
import {
  REPETIDOS_DO_LIVRO,
  traduzindoRecusasDoLivro,
} from '../../movimentacoes/services/recusas-do-livro.js';

export interface DependenciasDaBaixaMultipla {
  /** O da `FachadaDeVariasParcelas`. */
  readonly nucleo: Pick<NucleoDaBaixa<TitulosBaixados, BaixaMultiplaDto>, 'registrar'>;
  readonly logger: Pick<Logger, 'warn'>;
}

export interface PedidoDeBaixaMultipla {
  readonly ator: Ator;
  readonly entrada: EntradaBaixaMultipla;
  /** A `Idempotency-Key` do cliente; o livro grava a derivada. */
  readonly chave: string;
  readonly origem: OrigemRequisicao;
}

/** Pagar ou receber várias parcelas numa movimentação só (`POST /baixas`, S6.6c). */
export class BaixaMultiplaService {
  constructor(private readonly deps: DependenciasDaBaixaMultipla) {}

  /** O `valorTotal` fica no validator: o livro grava a soma dos itens, que é igual a ele. */
  async registrar({ ator, entrada, chave, origem }: PedidoDeBaixaMultipla): Promise<BaixaMultiplaDto> {
    const { nucleo, logger } = this.deps;
    const { contaId, dataEfetiva, descricao, comprovanteArquivoId, justificativa, titulos } = entrada;
    const pagamento = { contaId, dataEfetiva, descricao, comprovanteArquivoId, justificativa, titulos };
    const alvo = { tituloIds: titulos.map(({ tituloId }) => tituloId) };
    return traduzindoRecusasDoLivro({ logger, repetidos: REPETIDOS_DO_LIVRO, alvo }, async () =>
      nucleo.registrar({ ...pagamento, ator, chave, origem }),
    );
  }
}
