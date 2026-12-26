import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco } from '../../../infra/db/banco.js';
import type { SaldosDto, SaldosMapper } from '../mappers/saldos.mapper.js';
import type { SaldosRepository } from '../repositories/saldos.repository.js';

export interface DependenciasDosSaldos {
  readonly banco: Banco;
  readonly saldos: SaldosRepository;
  readonly mapper: SaldosMapper;
}

/** O saldo de agora de cada conta da empresa ativa (`GET /contas/saldos`, D85 i, j). Sem auditoria. */
export class SaldosService {
  constructor(private readonly deps: DependenciasDosSaldos) {}

  async listar(ator: Ator): Promise<SaldosDto> {
    const contas = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.saldos.listar(tx, ator.organizacaoId),
    );
    return this.deps.mapper.paraDto(contas);
  }
}
