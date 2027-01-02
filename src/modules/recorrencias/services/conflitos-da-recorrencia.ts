import type { Logger } from '../../../infra/logger.js';
import { mensagemDaRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { ErroConflito, ErroRegra } from '../../../shared/errors/index.js';

/**
 * Os textos dos gatilhos da migration `recorrencias` que só recusam a gravação quando a recorrência mudou
 * entre a leitura e a escrita. Todo outro 42501 (RLS, GRANT, editor não registrado) é defeito nosso e sobe
 * como erro interno. Um teste de integração confere que cada texto existe nas funções do banco.
 */
export const RECUSAS_POR_CORRIDA: ReadonlySet<string> = new Set([
  'recorrencias: recorrência cancelada ou encerrada não muda',
  'recorrencia_valores: valor já usado em título gerado não muda',
]);

const INDICE_DA_VIGENCIA = 'recorrencia_valores_vigencia_uk';

export interface GravacaoDaRecorrencia {
  readonly logger: Pick<Logger, 'warn'>;
  readonly recorrenciaId: string;
}

/**
 * Roda a gravação, com a recorrência travada: a recusa por corrida vira 409 `estado_alterado`, com um aviso no
 * log (só o id e o texto do banco), e a vigência que outro gravou, 422 `recorrencia_vigencia_repetida`. Os
 * outros erros passam como vieram.
 */
export async function gravandoSemCorrida<T>(
  { logger, recorrenciaId }: GravacaoDaRecorrencia,
  escrita: () => Promise<T>,
): Promise<T> {
  try {
    return await escrita();
  } catch (erro) {
    const repetida = restricaoDaUnicidade(erro) === INDICE_DA_VIGENCIA;
    if (repetida) throw new ErroRegra('recorrencia_vigencia_repetida');
    const recusa = mensagemDaRecusa(erro);
    if (recusa === null || !RECUSAS_POR_CORRIDA.has(recusa)) throw erro;
    logger.warn(
      { recorrenciaId, recusa },
      'gravação da recorrência recusada pelo banco: 409 estado_alterado',
    );
    throw new ErroConflito('estado_alterado');
  }
}

/** A versão lida sob a trava já não é a do UPDATE: 409 sem detalhes. */
export function exigirGravada(gravou: boolean): void {
  if (!gravou) throw new ErroConflito('estado_alterado');
}
