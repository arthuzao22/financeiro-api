import { CAMPOS_SENSIVEIS, VALOR_REDIGIDO } from '../logger.js';
import type { DadoAuditado } from '../transicoes/portas.js';

type Registro = Readonly<Record<string, DadoAuditado>>;

const SENSIVEIS: ReadonlySet<string> = new Set(CAMPOS_SENSIVEIS.map((campo) => campo.toLowerCase()));

function ehLista(valor: DadoAuditado): valor is readonly DadoAuditado[] {
  return Array.isArray(valor);
}

function ehObjeto(valor: DadoAuditado): valor is Registro {
  return typeof valor === 'object' && valor !== null && !ehLista(valor);
}

function mascararValor(valor: DadoAuditado): DadoAuditado {
  if (ehLista(valor)) return valor.map(mascararValor);
  if (ehObjeto(valor)) return mascararRegistro(valor);
  return valor;
}

/**
 * Troca por `[redigido]` o valor de toda chave sensível (a mesma lista da redação do log:
 * senhas, tokens, documentos, dados bancários e Pix), em qualquer nível de `antes`/`depois`.
 * A auditoria registra que o campo mudou, não o valor.
 */
export function mascararRegistro(registro: Registro): Registro {
  return Object.fromEntries(
    Object.entries(registro).map(([chave, valor]) => [
      chave,
      SENSIVEIS.has(chave.toLowerCase()) ? VALOR_REDIGIDO : mascararValor(valor),
    ]),
  );
}
