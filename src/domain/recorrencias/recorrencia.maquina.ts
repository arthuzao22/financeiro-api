import type { Guard } from '../estados/tipos.js';
import { MaquinaDeEstados } from '../estados/maquina-de-estados.js';

/** Estados da recorrência. */
export const STATUS_DA_RECORRENCIA = ['ativa', 'pausada', 'cancelada', 'encerrada'] as const;
export type StatusDaRecorrencia = (typeof STATUS_DA_RECORRENCIA)[number];

export const ACOES_DA_RECORRENCIA = ['pausar', 'retomar', 'cancelar', 'encerrar'] as const;
export type AcaoDaRecorrencia = (typeof ACOES_DA_RECORRENCIA)[number];

export interface ContextoDaRecorrencia {
  /**
   * Ainda há data a gerar. Ao retomar, do maior entre hoje e a próxima que estava marcada: a data
   * final pode ter passado durante a pausa.
   */
  readonly temProximaData: boolean;
}

const comProximaDataGuard: Guard<ContextoDaRecorrencia> = {
  codigo: 'recorrencia_sem_proxima_data',
  permite: ({ temProximaData }) => temProximaData,
};

const semProximaDataGuard: Guard<ContextoDaRecorrencia> = {
  codigo: 'recorrencia_com_proxima_data',
  permite: ({ temProximaData }) => !temProximaData,
};

/**
 * Ciclo de vida da recorrência. Nenhuma ação mexe nos títulos já gerados.
 *
 *   ativa --pausar--> pausada
 *   pausada --retomar (ainda há data a gerar)--> ativa
 *   ativa | pausada --cancelar--> cancelada
 *   ativa --encerrar (sistema; acabou, pela data final ou pela quantidade)--> encerrada
 */
export const maquinaDaRecorrencia = new MaquinaDeEstados<
  StatusDaRecorrencia,
  AcaoDaRecorrencia,
  ContextoDaRecorrencia
>({
  nome: 'recorrencia',
  estados: STATUS_DA_RECORRENCIA,
  finais: ['cancelada', 'encerrada'],
  transicoes: [
    ['pausar', { de: ['ativa'], para: 'pausada', origens: ['painel'], permissao: 'recorrencias.gerenciar' }],
    [
      'retomar',
      {
        de: ['pausada'],
        para: 'ativa',
        origens: ['painel'],
        permissao: 'recorrencias.gerenciar',
        guards: [comProximaDataGuard],
      },
    ],
    [
      'cancelar',
      {
        de: ['ativa', 'pausada'],
        para: 'cancelada',
        origens: ['painel'],
        permissao: 'recorrencias.gerenciar',
      },
    ],
    ['encerrar', { de: ['ativa'], para: 'encerrada', origens: ['sistema'], guards: [semProximaDataGuard] }],
  ],
});
