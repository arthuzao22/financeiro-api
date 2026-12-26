import { AlocacoesRepository } from '../modules/movimentacoes/repositories/alocacoes.repository.js';
import { ClassificacoesRepository } from '../modules/movimentacoes/repositories/classificacoes.repository.js';
import { FechamentoDaBaixaRepository } from '../modules/movimentacoes/repositories/fechamento-da-baixa.repository.js';
import { MovimentacoesRepository } from '../modules/movimentacoes/repositories/movimentacoes.repository.js';
import { LivroDaBaixaService } from '../modules/movimentacoes/services/livro-da-baixa.service.js';
import { LivroDasAvulsasService } from '../modules/movimentacoes/services/livro-das-avulsas.service.js';

/** O livro como as baixas o usam (S6.4b). */
export function montarLivroDaBaixa(): LivroDaBaixaService {
  return new LivroDaBaixaService({
    movimentacoes: new MovimentacoesRepository(),
    alocacoes: new AlocacoesRepository(),
    classificacoes: new ClassificacoesRepository(),
    fechamento: new FechamentoDaBaixaRepository(),
  });
}

/** O livro como a transferência, a tarifa, o rendimento e o ajuste o usam (S6.8). */
export function montarLivroDasAvulsas(): LivroDasAvulsasService {
  return new LivroDasAvulsasService({
    movimentacoes: new MovimentacoesRepository(),
    classificacoes: new ClassificacoesRepository(),
    fechamento: new FechamentoDaBaixaRepository(),
  });
}
