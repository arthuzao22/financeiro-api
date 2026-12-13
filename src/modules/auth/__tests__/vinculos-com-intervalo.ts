import type { Tx } from '../../../infra/db/banco.js';
import {
  type ChaveVinculo,
  type VinculoDeEmpresa,
  VinculosRepository,
} from '../repositories/vinculos.repository.js';

export interface Intervalos {
  /** Roda uma vez, depois da primeira listagem de vínculos (login: antes do INSERT da sessão). */
  readonly depoisDeListar?: () => Promise<void>;
  /**
   * Roda depois de `obterAtivo` achar o vínculo ativo com a empresa `organizacaoId` (o
   * `autenticar` e a troca de empresa conferem por ele).
   */
  readonly depoisDeConferir?: { readonly organizacaoId: string; readonly acao: () => Promise<void> };
}

/**
 * Dublê de corrida: confere os vínculos de verdade e, logo depois, muda o banco (ex.: suspende o
 * vínculo) antes da escrita que depende da conferência. Prova que o 42501 do RLS vira 401/404.
 */
export class VinculosComIntervalo extends VinculosRepository {
  private listou = false;

  constructor(private readonly intervalos: Intervalos) {
    super();
  }

  override async listarDeEmpresa(tx: Tx, usuarioId: string): Promise<VinculoDeEmpresa[]> {
    const vinculos = await super.listarDeEmpresa(tx, usuarioId);
    if (!this.listou && this.intervalos.depoisDeListar !== undefined) {
      this.listou = true;
      await this.intervalos.depoisDeListar();
    }
    return vinculos;
  }

  override async obterAtivo(tx: Tx, chave: ChaveVinculo): Promise<VinculoDeEmpresa | null> {
    const vinculo = await super.obterAtivo(tx, chave);
    const depois = this.intervalos.depoisDeConferir;
    if (vinculo !== null && depois?.organizacaoId === chave.organizacaoId) await depois.acao();
    return vinculo;
  }
}
