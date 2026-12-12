/**
 * Camada 3 de validação: regra de negócio que precisa de dados (banco, configuração).
 * Recusa lançando ErroRegra. Nunca altera dados.
 */
export interface Regra<C> {
  verificar(contexto: C): Promise<void>;
}
