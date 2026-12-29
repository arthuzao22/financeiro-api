import type { Tx } from '../db/banco.js';
import type { RegistradorDeAuditoria } from '../transicoes/portas.js';

/** Não grava nada: a ação do sistema cuja origem (o pedido da pessoa) já foi auditada. */
export class SemAuditoria implements RegistradorDeAuditoria<Tx> {
  async registrar(): Promise<void> {
    await Promise.resolve();
  }

  async registrarLote(): Promise<void> {
    await Promise.resolve();
  }
}
