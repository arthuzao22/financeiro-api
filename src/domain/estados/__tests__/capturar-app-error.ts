import { AppError } from '../../../shared/errors/index.js';

/** Executa a ação e devolve o `AppError` lançado; falha se não lançar ou se lançar outro erro. */
export function capturarAppError(acao: () => unknown): AppError {
  try {
    acao();
  } catch (erro) {
    if (erro instanceof AppError) return erro;
    throw erro;
  }
  throw new Error('deveria ter lançado AppError');
}

/** Versão assíncrona: aguarda a promessa e devolve o `AppError` com que ela rejeitou. */
export async function capturarAppErrorAssincrono(acao: () => Promise<unknown>): Promise<AppError> {
  try {
    await acao();
  } catch (erro) {
    if (erro instanceof AppError) return erro;
    throw erro;
  }
  throw new Error('deveria ter rejeitado com AppError');
}
