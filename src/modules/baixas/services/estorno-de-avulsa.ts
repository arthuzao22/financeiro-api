import { PERMISSOES_DO_ESTORNO_DE_AVULSA } from '../../../domain/baixas/acoes-da-movimentacao.js';
import { type DataDoEstorno, Estorno } from '../../../domain/baixas/estorno.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroPermissao } from '../../../shared/errors/index.js';
import type { ContasParaLancamentoService } from '../../contas-financeiras/services/contas-para-lancamento.service.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type {
  LivroDaBaixaService,
  MovimentacaoGravada,
} from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { MovimentacoesConciliadasService } from '../../movimentacoes/services/movimentacoes-conciliadas.service.js';
import type { ModulosDaEmpresaService } from '../../organizacoes/services/modulos-da-empresa.service.js';
import type { EstornoDto, EstornoGravado, EstornoMapper } from '../mappers/estorno.mapper.js';
import { chaveDoEstorno, exigirMesmoEstorno } from './chave-do-estorno.js';
import type { EstornoIniciado, EstornoPorTipo } from './estorno-por-tipo.js';
import type { GravacaoDoEstornoDeAvulsa, PernaAEstornar } from './gravacao-do-estorno-de-avulsa.js';

export interface DependenciasDoEstornoDeAvulsa {
  readonly livro: Pick<
    LivroDaBaixaService,
    'buscarPorId' | 'buscarPorChave' | 'buscarPar' | 'conferirFechamento'
  >;
  readonly contas: Pick<ContasParaLancamentoService, 'travarVarias'>;
  readonly conciliadas: Pick<MovimentacoesConciliadasService, 'exigirNenhuma'>;
  readonly modulos: Pick<ModulosDaEmpresaService, 'exigirContratado'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'exigirDoProprio'>;
  readonly gravacao: Pick<GravacaoDoEstornoDeAvulsa, 'gravar'>;
  readonly mapper: EstornoMapper;
}

/** O módulo e a permissão de quem movimenta: a rota não os exige, porque ela também estorna baixa (D84 a). */
const MODULO = 'bancario';
const PERMISSAO = 'bancario.movimentar';

/** O módulo antes: desligado, a permissão dele também some, e o motivo seria o errado. */
function exigirAcesso(ator: Ator): void {
  if (!ator.temModulo(MODULO)) throw new ErroPermissao('modulo_inativo', { modulo: MODULO });
  if (!ator.pode(PERMISSAO)) throw new ErroPermissao('sem_permissao', { permissao: PERMISSAO });
}

/** Cada original com a inversa dela, na mesma ordem; recusa o que `Estorno.de` recusa. */
function pernasDe(originais: readonly MovimentacaoGravada[], datas: DataDoEstorno): PernaAEstornar[] {
  const inversas = Estorno.de(originais, datas).movimentacoes;
  return originais.map((original, i) => {
    const inversa = inversas[i];
    if (inversa === undefined) throw new Error('Estorno sem a inversa de uma perna.');
    return { original, inversa };
  });
}

function comoEstorno(gravada: MovimentacaoGravada | undefined): EstornoGravado {
  const estornoDeId = gravada?.estornoDeId ?? null;
  if (gravada === undefined || estornoDeId === null) throw new Error('Par de estorno sem a outra perna.');
  return { ...gravada, estornoDeId };
}

/**
 * O estorno do que não paga título: tarifa, rendimento, ajuste e transferência, esta sempre com as duas
 * pernas, por qualquer uma (S6.8b; D84 a, b, j). Acesso → chave do livro → pernas lidas e conferidas, para
 * recusar sem travar → contas, num comando só → pernas relidas em OUTRO comando, porque só com as contas
 * travadas `estornoId` é definitivo → a conciliada é recusada, e uma perna basta (D83 k, D84 b) →
 * módulo e próprio vínculo relidos (403), a última trava → `GravacaoDoEstornoDeAvulsa` → conferências
 * antecipadas. Nunca trava título.
 */
export class EstornoDeAvulsa implements EstornoPorTipo {
  constructor(private readonly deps: DependenciasDoEstornoDeAvulsa) {}

  async estornar(tx: Tx, iniciado: EstornoIniciado): Promise<EstornoDto> {
    const { pedido } = iniciado;
    const { ator } = pedido;
    exigirAcesso(ator);
    const chave = { organizacaoId: ator.organizacaoId, chaveIdempotencia: chaveDoEstorno(pedido) };
    const gravada = await this.deps.livro.buscarPorChave(tx, chave);
    if (gravada === null) return this.gravar(tx, iniciado);
    await this.relerAcesso(tx, ator);
    return this.repetir(tx, ator, exigirMesmoEstorno(gravada, pedido));
  }

  private async relerAcesso(tx: Tx, ator: Ator): Promise<void> {
    await this.deps.modulos.exigirContratado(tx, ator.organizacaoId, MODULO);
    await this.deps.vinculos.exigirDoProprio(tx, ator, PERMISSOES_DO_ESTORNO_DE_AVULSA);
  }

  /** O que a chave já gravou, sem gravar nem auditar. */
  private async repetir(tx: Tx, ator: Ator, estorno: EstornoGravado): Promise<EstornoDto> {
    const { livro, mapper } = this.deps;
    const { id, parId } = estorno;
    if (parId === null) return mapper.semTitulos(estorno, null);
    const par = await livro.buscarPar(tx, { organizacaoId: ator.organizacaoId, parId });
    return mapper.semTitulos(estorno, comoEstorno(par.find((perna) => perna.id !== id)));
  }

  private async gravar(tx: Tx, iniciado: EstornoIniciado): Promise<EstornoDto> {
    const { gravacao, livro, mapper } = this.deps;
    const pernas = await this.travarPernas(tx, iniciado);
    await this.relerAcesso(tx, iniciado.pedido.ator);
    const { estorno, daOutraPerna } = await gravacao.gravar(tx, iniciado, pernas);
    await livro.conferirFechamento(tx);
    return mapper.semTitulos(estorno, daOutraPerna);
  }

  /** A do pedido primeiro: é dela a recusa quando as duas têm uma. */
  private async travarPernas(tx: Tx, iniciado: EstornoIniciado): Promise<PernaAEstornar[]> {
    const { pedido, hoje } = iniciado;
    const { organizacaoId } = pedido.ator;
    const { dataEfetiva: data } = pedido.entrada;
    const lidas = pernasDe(await this.lerPernas(tx, iniciado), { data, hoje });
    const contaIds = lidas.map(({ original }) => original.contaId);
    await this.deps.contas.travarVarias(tx, { organizacaoId, contaIds, data });
    const pernas = pernasDe(await this.lerPernas(tx, iniciado), { data, hoje });
    const ids = pernas.map(({ original }) => original.id);
    await this.deps.conciliadas.exigirNenhuma(tx, { organizacaoId, ids });
    return pernas;
  }

  private async lerPernas(tx: Tx, { pedido, original }: EstornoIniciado): Promise<MovimentacaoGravada[]> {
    const { livro } = this.deps;
    const { organizacaoId } = pedido.ator;
    const { id, parId } = original;
    if (parId !== null) {
      const [saida, entrada] = await livro.buscarPar(tx, { organizacaoId, parId });
      return saida.id === id ? [saida, entrada] : [entrada, saida];
    }
    const lida = await livro.buscarPorId(tx, { organizacaoId, id });
    if (lida === null) throw new Error('A movimentação sumiu do livro.');
    return [lida];
  }
}
