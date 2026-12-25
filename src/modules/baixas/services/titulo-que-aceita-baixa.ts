import type { Ator } from '../../../domain/permissoes/ator.js';
import { exigirLiberadoParaBaixa } from '../../../domain/titulos/liberado-para-baixa.js';
import { maquinaDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { ParcelaParaBaixa, TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';

/** Sem aprovação → 422 `aprovacao_pendente`; liquidado ou cancelado → 409 `transicao_invalida`. */
export function exigirTituloQueAceitaBaixa({ status }: Pick<TituloParaBaixa, 'status'>, ator: Ator): void {
  exigirLiberadoParaBaixa(status);
  // A própria máquina recusa o liquidado e o cancelado.
  maquinaDoTitulo.destino({
    acao: 'liquidar',
    estado: status,
    contexto: { temBaixas: true },
    ator,
    origem: 'sistema',
  });
}

/** De outro título ou cancelada → 404; liquidada → 422 `parcela_liquidada`. */
export function parcelaDevida(parcelas: readonly ParcelaParaBaixa[], id: string): ParcelaParaBaixa {
  const parcela = parcelas.find((outra) => outra.id === id);
  if (parcela === undefined) throw new ErroNaoEncontrado('Parcela');
  if (parcela.status === 'liquidada') throw new ErroRegra('parcela_liquidada');
  return parcela;
}
