import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { ContasRepository, DadosDaConta } from '../repositories/contas.repository.js';

export interface ContaDoLancamento {
  readonly organizacaoId: string;
  readonly contaId: string;
  /** Data efetiva do lançamento. */
  readonly data: DataDeNegocio;
}

export interface ContasDoLancamento {
  readonly organizacaoId: string;
  /** As recusas saem nesta ordem; as travas, por id. */
  readonly contaIds: readonly string[];
  readonly data: DataDeNegocio;
}

function conferir(contaId: string, conta: DadosDaConta | undefined, data: DataDeNegocio): void {
  if (conta === undefined) throw new ErroRegra('conta_inexistente', { contaId });
  if (!conta.ativo) throw new ErroRegra('conta_inativa', { contaId });
  const { dataSaldoInicial } = conta.campos;
  if (!data.menorQue(dataSaldoInicial)) return;
  const detalhes = { contaId, dataSaldoInicial: dataSaldoInicial.paraTexto() };
  throw new ErroRegra('movimentacao_antes_do_corte', detalhes);
}

/** As contas que recebem um lançamento no livro, conferidas e travadas até o COMMIT. */
export class ContasParaLancamentoService {
  constructor(private readonly contas: Pick<ContasRepository, 'travarVarias'>) {}

  /** `travarVarias` com uma conta só. */
  async travar(tx: Tx, { organizacaoId, contaId, data }: ContaDoLancamento): Promise<void> {
    await this.travarVarias(tx, { organizacaoId, contaIds: [contaId], data });
  }

  /**
   * `FOR UPDATE` num comando só, por id, depois de títulos, parcelas e categorias (só o próprio vínculo vem
   * depois). Recusas (422), todas com `detalhes.contaId`, conta a conta e nesta ordem: `conta_inexistente`
   * (ou de outra empresa), `conta_inativa`, `movimentacao_antes_do_corte` com `detalhes.dataSaldoInicial`
   * (D48 b).
   */
  async travarVarias(tx: Tx, { organizacaoId, contaIds, data }: ContasDoLancamento): Promise<void> {
    const travadas = await this.contas.travarVarias(tx, { organizacaoId, ids: contaIds });
    const porId = new Map(travadas.map((conta) => [conta.id, conta]));
    for (const contaId of contaIds) conferir(contaId, porId.get(contaId), data);
  }
}
