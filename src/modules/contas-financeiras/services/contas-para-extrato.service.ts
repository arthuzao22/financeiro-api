import type { ContaEscolhida } from '../../../domain/extratos/conta-do-arquivo.js';
import type { AberturaDaConta } from '../../../domain/extratos/saldo-informado.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { ChaveDaConta, ContasRepository, DadosDaConta } from '../repositories/contas.repository.js';

/** O que a leitura do extrato precisa saber da conta. */
export interface ContaDoExtrato {
  readonly escolhida: ContaEscolhida;
  readonly abertura: AberturaDaConta;
  readonly ativa: boolean;
  /** Falso no caixa: não tem banco nem extrato. */
  readonly aceitaExtrato: boolean;
}

function daGravada(conta: DadosDaConta | null): ContaDoExtrato {
  if (conta === null) throw new Error('A conta da importação não existe na empresa do contexto.');
  const { tipo, agencia, conta: numero, saldoInicial, dataSaldoInicial } = conta.campos;
  return {
    escolhida: { tipo, agencia, numero },
    abertura: { saldo: saldoInicial, corte: dataSaldoInicial },
    ativa: conta.ativo,
    aceitaExtrato: tipo !== 'caixa',
  };
}

/**
 * A conta como a importação de extrato a usa. Quem mexe numa importação trava a conta antes dela: as ações
 * da mesma conta entram em fila.
 */
export class ContasParaExtratoService {
  constructor(private readonly contas: Pick<ContasRepository, 'obter' | 'travar'>) {}

  /**
   * Trava a conta que vai receber um arquivo. Recusas (422), todas com `detalhes.contaId`, nesta ordem:
   * `conta_inexistente` (ou de outra empresa), `conta_inativa`, `conta_nao_aceita_extrato` (caixa).
   */
  async travarParaImportar(tx: Tx, chave: ChaveDaConta): Promise<ContaDoExtrato> {
    const contaId = chave.id;
    const gravada = await this.contas.travar(tx, chave);
    if (gravada === null) throw new ErroRegra('conta_inexistente', { contaId });
    const conta = daGravada(gravada);
    if (!conta.ativa) throw new ErroRegra('conta_inativa', { contaId });
    if (!conta.aceitaExtrato) throw new ErroRegra('conta_nao_aceita_extrato', { contaId });
    return conta;
  }

  /** A conta de uma importação que já existe. */
  async obter(tx: Tx, chave: ChaveDaConta): Promise<ContaDoExtrato> {
    return daGravada(await this.contas.obter(tx, chave));
  }

  /** `obter` com `FOR UPDATE`. */
  async travar(tx: Tx, chave: ChaveDaConta): Promise<ContaDoExtrato> {
    return daGravada(await this.contas.travar(tx, chave));
  }
}
