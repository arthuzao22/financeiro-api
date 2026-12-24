import { AlocacoesRepository } from '../modules/movimentacoes/repositories/alocacoes.repository.js';
import { ClassificacoesRepository } from '../modules/movimentacoes/repositories/classificacoes.repository.js';
import { FechamentoDaBaixaRepository } from '../modules/movimentacoes/repositories/fechamento-da-baixa.repository.js';
import { MovimentacoesRepository } from '../modules/movimentacoes/repositories/movimentacoes.repository.js';
import { LivroDaBaixaService } from '../modules/movimentacoes/services/livro-da-baixa.service.js';

/** O livro como as baixas o usam (S6.4b). */
export function montarLivroDaBaixa(): LivroDaBaixaService {
  return new LivroDaBaixaService({
    movimentacoes: new MovimentacoesRepository(),
    alocacoes: new AlocacoesRepository(),
    classificacoes: new ClassificacoesRepository(),
    fechamento: new FechamentoDaBaixaRepository(),
  });
}
