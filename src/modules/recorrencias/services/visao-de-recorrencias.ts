import type { Ator } from '../../../domain/permissoes/ator.js';
import type { VisaoDaRecorrencia } from '../../../domain/recorrencias/acoes-da-recorrencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';

export interface DependenciasDaVisao {
  readonly fuso: FusoDaEmpresaRepository;
  readonly agora: () => Date;
}

/** A visão com o ator inteiro, que traz a empresa. */
export interface VisaoNaEmpresa extends VisaoDaRecorrencia {
  readonly ator: Ator;
}

/** Quem vê e o dia de hoje no fuso da empresa (D117 b), lido na transação de quem chama. */
export class VisaoDeRecorrencias {
  constructor(private readonly deps: DependenciasDaVisao) {}

  async de(tx: Tx, ator: Ator): Promise<VisaoNaEmpresa> {
    const fuso = await this.deps.fuso.ler(tx, ator.organizacaoId);
    return { ator, hoje: DataDeNegocio.hoje(this.deps.agora(), fuso) };
  }
}
