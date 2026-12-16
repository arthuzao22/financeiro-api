import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import { FUNCOES_DE_CATEGORIA } from '../funcao-da-categoria.js';
import type { RegraDoModelo } from './regra-do-modelo.js';

/**
 * Cada função fixa precisa estar em alguma categoria do modelo: os lançamentos automáticos (juros,
 * multa, desconto, taxa, intragrupo) dependem dela. Um problema por função que falta, com o nome
 * da função no lugar do código.
 */
export class FuncaoAusenteRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo): ProblemaDoModelo[] {
    const presentes = new Set(entrada.categorias.map((categoria) => categoria.funcao));
    return FUNCOES_DE_CATEGORIA.filter((funcao) => !presentes.has(funcao)).map((funcao) => ({
      regra: 'funcao_ausente',
      codigo: funcao,
    }));
  }
}
