import { extratoDaConta, periodoDoExtrato } from '../../../domain/contas-financeiras/extrato-da-conta.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { Periodo } from '../../../domain/valores/periodo.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { ExtratoDto, ExtratoMapper, PartesDoExtrato } from '../mappers/extrato.mapper.js';
import type { ContaNoPeriodo, ExtratoRepository } from '../repositories/extrato.repository.js';
import type { EntradaExtratoDaConta } from '../validators/extrato-da-conta.validator.js';

export interface DependenciasDoExtrato {
  readonly banco: Banco;
  readonly extrato: ExtratoRepository;
  readonly mapper: ExtratoMapper;
}

export interface PedidoDeExtrato extends EntradaExtratoDaConta {
  readonly contaId: string;
}

/**
 * O saldo anterior e os dias são duas consultas: um lançamento entre elas não pode aparecer só na segunda.
 */
const NUM_RETRATO_SO = { retratoUnico: true } as const;

/** O extrato por dia de uma conta da empresa ativa (`GET /contas/:id/extrato`, D85 d a h). Sem auditoria. */
export class ExtratoService {
  constructor(private readonly deps: DependenciasDoExtrato) {}

  async obter(ator: Ator, { contaId, inicio, fim }: PedidoDeExtrato): Promise<ExtratoDto> {
    const pedido = { organizacaoId: ator.organizacaoId, contaId, periodo: Periodo.deTextos(inicio, fim) };
    const partes = await this.deps.banco.comTenant(
      ator.noBanco(),
      async (tx) => this.ler(tx, pedido),
      NUM_RETRATO_SO,
    );
    return this.deps.mapper.paraDto(partes);
  }

  private async ler(tx: Tx, pedido: ContaNoPeriodo): Promise<PartesDoExtrato> {
    const conta = await this.deps.extrato.conta(tx, pedido);
    if (conta === null) throw new ErroNaoEncontrado('Conta');
    const periodo = periodoDoExtrato(pedido.periodo, conta.dataSaldoInicial);
    const dias = await this.deps.extrato.dias(tx, { ...pedido, periodo });
    return { conta, periodo, extrato: extratoDaConta(conta.saldoAnterior, dias) };
  }
}
