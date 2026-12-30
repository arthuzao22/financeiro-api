import type { Ator } from '../../../domain/permissoes/ator.js';
import type { PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { ModulosDaEmpresaService } from '../../organizacoes/services/modulos-da-empresa.service.js';

export interface DependenciasDoAcessoBancario {
  readonly modulos: Pick<ModulosDaEmpresaService, 'exigirContratado'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
}

/** O que a rota já exigiu, conferido de novo na transação: pode ter caído enquanto o pedido esperava. */
export class AcessoBancario {
  constructor(private readonly deps: DependenciasDoAcessoBancario) {}

  /**
   * 403 `modulo_inativo` e depois `sem_permissao`. Trava o próprio vínculo, a última trava de quem lança.
   * `tambem`: o que a rota de quem chama exige além de `bancario.movimentar`.
   */
  async reler(tx: Tx, ator: Ator, tambem: readonly PermissaoDaEmpresa[] = []): Promise<void> {
    await this.deps.modulos.exigirContratado(tx, ator.organizacaoId, 'bancario');
    await this.deps.vinculos.exigirDoProprio(tx, ator, ['bancario.movimentar', ...tambem]);
  }
}
