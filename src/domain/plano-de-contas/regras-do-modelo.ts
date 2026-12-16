import { CicloRegra } from './regras/ciclo.regra.js';
import { CodigoRepetidoRegra } from './regras/codigo-repetido.regra.js';
import { FuncaoAusenteRegra } from './regras/funcao-ausente.regra.js';
import { FuncaoEmSinteticaRegra } from './regras/funcao-em-sintetica.regra.js';
import { FuncaoNaturezaIncompativelRegra } from './regras/funcao-natureza-incompativel.regra.js';
import { FuncaoRepetidaRegra } from './regras/funcao-repetida.regra.js';
import { LinhaDreObrigatoriaRegra } from './regras/linha-dre-obrigatoria.regra.js';
import { LinhaDreProibidaRegra } from './regras/linha-dre-proibida.regra.js';
import { LinhaInexistenteRegra } from './regras/linha-inexistente.regra.js';
import { LinhaNaoSomaRegra } from './regras/linha-nao-soma.regra.js';
import { LinhaSomaAusenteRegra } from './regras/linha-soma-ausente.regra.js';
import { NaturezaDiferenteDoPaiRegra } from './regras/natureza-diferente-do-pai.regra.js';
import { OrdemRepetidaRegra } from './regras/ordem-repetida.regra.js';
import { PaiAnaliticoRegra } from './regras/pai-analitico.regra.js';
import { PaiInexistenteRegra } from './regras/pai-inexistente.regra.js';
import { ProfundidadeExcedidaRegra } from './regras/profundidade-excedida.regra.js';
import type { RegraDoModelo } from './regras/regra-do-modelo.js';

export type { RegraDoModelo } from './regras/regra-do-modelo.js';

/**
 * As regras entre itens do modelo (D44), na ordem em que os problemas aparecem. Regra nova =
 * classe nova em `regras/` e uma linha aqui. Espelham os CHECKs e o gatilho
 * `modelo_categorias_conferir` (que continuam como última barreira) e acrescentam as de função, a de
 * profundidade (teto do gatilho `arvore_tem_ciclo`) e a de linha `soma`.
 */
export const REGRAS_DO_MODELO: readonly RegraDoModelo[] = Object.freeze([
  new CodigoRepetidoRegra(),
  new OrdemRepetidaRegra(),
  new PaiInexistenteRegra(),
  new PaiAnaliticoRegra(),
  new NaturezaDiferenteDoPaiRegra(),
  new CicloRegra(),
  new ProfundidadeExcedidaRegra(),
  new LinhaInexistenteRegra(),
  new LinhaNaoSomaRegra(),
  new LinhaDreObrigatoriaRegra(),
  new LinhaDreProibidaRegra(),
  new LinhaSomaAusenteRegra(),
  new FuncaoRepetidaRegra(),
  new FuncaoEmSinteticaRegra(),
  new FuncaoNaturezaIncompativelRegra(),
  new FuncaoAusenteRegra(),
]);
