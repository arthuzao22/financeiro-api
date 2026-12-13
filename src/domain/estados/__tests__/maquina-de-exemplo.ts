import { MaquinaDeEstados } from '../maquina-de-estados.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import type { AtorDaTransicao, Guard } from '../tipos.js';

/**
 * Máquina neutra só para testar o mecanismo (S0.8). As máquinas reais (título, parcela...)
 * nascem nas partes do docs/04 e terão os próprios testes. As permissões são do catálogo (S1.2)
 * só porque o tipo exige: titulos.editar faz o papel de "fechar" e titulos.cancelar o de "cancelar".
 *
 * aberto --fechar--> fechado --reabrir--> aberto
 * aberto --cancelar (justificativa)--> cancelado
 */
export type EstadoExemplo = 'aberto' | 'fechado' | 'cancelado';
export type AcaoExemplo = 'fechar' | 'cancelar' | 'reabrir' | 'anotar';

export interface ContextoExemplo {
  readonly pendencias: number;
}

export const SEM_PENDENCIAS: ContextoExemplo = { pendencias: 0 };
export const COM_PENDENCIAS: ContextoExemplo = { pendencias: 2 };

export const semPendencias: Guard<ContextoExemplo> = {
  codigo: 'exemplo_com_pendencias',
  permite: (contexto) => contexto.pendencias === 0,
};

export const maquinaExemplo = new MaquinaDeEstados<EstadoExemplo, AcaoExemplo, ContextoExemplo>({
  nome: 'exemplo',
  estados: ['aberto', 'fechado', 'cancelado'],
  finais: ['cancelado'],
  transicoes: [
    [
      'fechar',
      {
        de: ['aberto'],
        para: 'fechado',
        origens: ['painel', 'sistema'],
        permissao: 'titulos.editar',
        guards: [semPendencias],
      },
    ],
    [
      'cancelar',
      {
        de: ['aberto', 'fechado'],
        para: 'cancelado',
        origens: ['painel'],
        permissao: 'titulos.cancelar',
        exigeJustificativa: true,
      },
    ],
    ['reabrir', { de: ['fechado'], para: 'aberto', origens: ['integracao'] }],
    // Sem permissão: qualquer ator do painel pode, desde que a origem seja aceita.
    ['anotar', { de: ['aberto', 'fechado'], para: 'aberto', origens: ['painel'] }],
  ],
});

/** Ator do painel com as permissões dadas. */
export function atorCom(...permissoes: Permissao[]): AtorDaTransicao {
  return { usuarioId: 'usuario-1', pode: (permissao) => permissoes.includes(permissao) };
}

export const SISTEMA: AtorDaTransicao = { usuarioId: null, pode: () => false };
