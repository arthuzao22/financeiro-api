import { ErroRegra } from '../../../shared/errors/index.js';
import type { Regra } from '../../../shared/validators/regra.js';
import type { ReferenciasDoTituloRepository } from '../repositories/referencias-do-titulo.repository.js';
import type { ContextoDaConta } from './contexto-das-referencias.js';

/**
 * D52 (f): a conta prevista, quando veio, é da empresa (`conta_inexistente`) e ativa
 * (`conta_inativa`); 422 com `detalhes.contaPrevistaId`. Trava `FOR SHARE`. Serve à criação e à
 * edição do título (no conjunto das referências) e ao agendamento da parcela (sozinha, D55 d).
 */
export class ContaPrevistaAtivaRegra implements Regra<ContextoDaConta> {
  constructor(private readonly referencias: ReferenciasDoTituloRepository) {}

  async verificar(contexto: ContextoDaConta): Promise<void> {
    const { tx, organizacaoId, contaPrevistaId } = contexto;
    if (contaPrevistaId === null) return;
    const conta = await this.referencias.conta(tx, organizacaoId, contaPrevistaId);
    if (conta === null) throw new ErroRegra('conta_inexistente', { contaPrevistaId });
    if (!conta.ativo) throw new ErroRegra('conta_inativa', { contaPrevistaId });
  }
}
