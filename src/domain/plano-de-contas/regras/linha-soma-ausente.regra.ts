import type { EntradaDoModelo, ProblemaDoModelo } from '../entrada-do-modelo.js';
import type { RegraDoModelo } from './regra-do-modelo.js';

/** A DRE precisa de ao menos uma linha `soma` (só ela recebe categorias). Regra do modelo: código `null`. */
export class LinhaSomaAusenteRegra implements RegraDoModelo {
  conferir(entrada: EntradaDoModelo): ProblemaDoModelo[] {
    if (entrada.linhas.some((linha) => linha.tipo === 'soma')) return [];
    return [{ regra: 'linha_soma_ausente', codigo: null }];
  }
}
