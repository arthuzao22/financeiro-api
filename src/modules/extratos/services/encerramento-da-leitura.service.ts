import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { ContasParaExtratoService } from '../../contas-financeiras/services/contas-para-extrato.service.js';
import type { PedidoDeProcessamento } from '../eventos/eventos-da-importacao.js';
import type { ImportacoesRepository } from '../repositories/importacoes.repository.js';
import type { TransicoesDoSistema } from './transicoes-do-sistema.js';

/** O arquivo pode estar bom: não deu para ler. A pessoa importa de novo. */
const CODIGO = 'leitura_indisponivel';

export interface DependenciasDoEncerramento {
  readonly banco: Banco;
  readonly importacoes: ImportacoesRepository;
  readonly contas: ContasParaExtratoService;
  readonly transicoes: TransicoesDoSistema;
}

/**
 * Acabaram as tentativas de ler o arquivo: a importação vai para `falhou`, senão prenderia a conta até vencer.
 * Só mexe na que ainda está `processando`, então pode repetir.
 */
export class EncerramentoDaLeituraService {
  constructor(private readonly deps: DependenciasDoEncerramento) {}

  async encerrar(pedido: PedidoDeProcessamento): Promise<void> {
    await this.deps.banco.comTenant(pedido, async (tx) => this.falhar(tx, pedido));
  }

  /** A conta é travada antes, como em toda ação da importação; por isso o status é lido de novo. */
  private async falhar(tx: Tx, { importacaoId: id, organizacaoId }: PedidoDeProcessamento): Promise<void> {
    const chave = { id, organizacaoId };
    const importacao = await this.deps.importacoes.obterParaLer(tx, chave);
    if (importacao?.status !== 'processando') return;
    await this.deps.contas.travar(tx, { id: importacao.contaId, organizacaoId });
    const atual = await this.deps.importacoes.obterParaLer(tx, chave);
    if (atual?.status !== 'processando') return;
    await this.deps.transicoes.falhar(tx, chave, { tipo: 'recusado', codigo: CODIGO, erros: [] });
  }
}
