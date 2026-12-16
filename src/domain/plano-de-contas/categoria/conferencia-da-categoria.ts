import type { NoDaCategoria } from '../arvore-de-categorias.js';
import type { ContextoDaCategoria, RegraDaCategoria } from './regra-da-categoria.js';
import { CicloRegra } from './regras/ciclo.regra.js';
import { ComFilhaAtivaRegra } from './regras/com-filha-ativa.regra.js';
import { ComFilhasRegra } from './regras/com-filhas.regra.js';
import { FuncaoEmSinteticaRegra } from './regras/funcao-em-sintetica.regra.js';
import { FuncaoExigeAtivaRegra } from './regras/funcao-exige-ativa.regra.js';
import { FuncaoNaturezaIncompativelRegra } from './regras/funcao-natureza-incompativel.regra.js';
import { LinhaDreInativaRegra } from './regras/linha-dre-inativa.regra.js';
import { LinhaDreInexistenteRegra } from './regras/linha-dre-inexistente.regra.js';
import { LinhaDreNaoSomaRegra } from './regras/linha-dre-nao-soma.regra.js';
import { LinhaDreProibidaRegra } from './regras/linha-dre-proibida.regra.js';
import { NaturezaDiferenteDoPaiRegra } from './regras/natureza-diferente-do-pai.regra.js';
import { PaiAnaliticaRegra } from './regras/pai-analitica.regra.js';
import { PaiInativoRegra } from './regras/pai-inativo.regra.js';
import { PaiInexistenteRegra } from './regras/pai-inexistente.regra.js';
import { ProfundidadeExcedidaRegra } from './regras/profundidade-excedida.regra.js';
import { SemLinhaDreRegra } from './regras/sem-linha-dre.regra.js';

/**
 * As regras da categoria da empresa (S3.5), na ordem em que recusam. Regra nova = classe nova em
 * `regras/` e uma linha aqui. Espelham o gatilho `categorias_conferir` e os CHECKs (que ficam como
 * última barreira) e acrescentam as de profundidade, linha ativa e função (D47).
 */
export const REGRAS_DA_CATEGORIA: readonly RegraDaCategoria[] = Object.freeze([
  new PaiInexistenteRegra(),
  new PaiAnaliticaRegra(),
  new NaturezaDiferenteDoPaiRegra(),
  new CicloRegra(),
  new ProfundidadeExcedidaRegra(),
  new ComFilhasRegra(),
  new PaiInativoRegra(),
  new ComFilhaAtivaRegra(),
  new LinhaDreInexistenteRegra(),
  new SemLinhaDreRegra(),
  new LinhaDreProibidaRegra(),
  new LinhaDreNaoSomaRegra(),
  new LinhaDreInativaRegra(),
  new FuncaoEmSinteticaRegra(),
  new FuncaoNaturezaIncompativelRegra(),
  new FuncaoExigeAtivaRegra(),
]);

/**
 * Confere a categoria como ficará (criar, alterar, mover, ativar, desativar, atribuir função) contra
 * todas as regras, sem `switch` por ação: o estado final decide.
 */
export class ConferenciaDaCategoria {
  /** O código da primeira regra que recusa, ou `null`. */
  primeiraRecusa(proposta: NoDaCategoria, contexto: ContextoDaCategoria): string | null {
    for (const regra of REGRAS_DA_CATEGORIA) {
      const recusa = regra.conferir(proposta, contexto);
      if (recusa !== null) return recusa;
    }
    return null;
  }
}
