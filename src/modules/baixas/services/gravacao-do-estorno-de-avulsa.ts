import type { Movimentacao } from '../../../domain/baixas/movimentacao.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type {
  LivroDaBaixaService,
  MovimentacaoGravada,
} from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { EstornoGravado } from '../mappers/estorno.mapper.js';
import { chaveDoEstorno } from './chave-do-estorno.js';
import type { EstornoIniciado } from './estorno-por-tipo.js';
import { lancarInversa } from './gravacao-do-estorno.js';
import { type PernaEstornada, retratoDoEstornoDeAvulsa } from './retrato-do-estorno-de-avulsa.js';

export interface DependenciasDaGravacaoDoEstornoDeAvulsa {
  readonly livro: Pick<LivroDaBaixaService, 'lancarEstorno'>;
  readonly auditor: Pick<Auditor, 'registrar'>;
}

export interface PernaAEstornar {
  readonly original: MovimentacaoGravada;
  /** De `Estorno.de`. */
  readonly inversa: Movimentacao;
}

export interface EstornoDeAvulsaGravado {
  /** O da movimentação pedida. */
  readonly estorno: EstornoGravado;
  /** Só na transferência. */
  readonly daOutraPerna: EstornoGravado | null;
}

const ACAO = 'movimentacao.estornar';
const ENTIDADE = 'movimentacao';

/** A escrita do estorno de uma avulsa, com tudo conferido e travado (RN-04, RN-18). */
export class GravacaoDoEstornoDeAvulsa {
  constructor(private readonly deps: DependenciasDaGravacaoDoEstornoDeAvulsa) {}

  /** `pernas`: a pedida primeiro. Livro → um registro de auditoria, também na transferência (D84 j). */
  async gravar(
    tx: Tx,
    iniciado: EstornoIniciado,
    pernas: readonly PernaAEstornar[],
  ): Promise<EstornoDeAvulsaGravado> {
    const estornadas = await this.lancar(tx, iniciado, pernas);
    const [pedida, outra] = estornadas;
    if (pedida === undefined) throw new Error('Estorno sem movimentação.');
    // Na transferência, a entidade é sempre a perna de saída, como na criação.
    const auditada = estornadas.find(({ original }) => original.sentido === 'saida') ?? pedida;
    const { ator, origem } = iniciado.pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: ACAO,
      entidadeTipo: ENTIDADE,
      entidadeId: auditada.original.id,
      depois: retratoDoEstornoDeAvulsa(iniciado.justificativa, pedida, estornadas),
      origem,
    });
    return { estorno: pedida.estorno, daOutraPerna: outra?.estorno ?? null };
  }

  private async lancar(
    tx: Tx,
    { pedido, original: pedida }: EstornoIniciado,
    pernas: readonly PernaAEstornar[],
  ): Promise<PernaEstornada[]> {
    const parId = pedida.parId === null ? null : novoUuidV7();
    const estornadas: PernaEstornada[] = [];
    for (const { original, inversa } of pernas) {
      const nome = original.id === pedida.id ? 'estorno' : 'estorno_da_outra_perna';
      const chaveIdempotencia = chaveDoEstorno(pedido, nome);
      const aLancar = { ator: pedido.ator, original, inversa, chaveIdempotencia, parId };
      estornadas.push({ original, estorno: await lancarInversa(tx, this.deps.livro, aLancar) });
    }
    return estornadas;
  }
}
