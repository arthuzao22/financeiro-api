import { z } from 'zod';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { SolicitacaoTravada, TituloDaSolicitacao } from './solicitacoes.repository.js';

export interface ParcelaDaEmpresa {
  readonly organizacaoId: string;
  readonly parcelaId: string;
}

/** O teto de multa e juros que vale em cada parcela; a parcela sem teto não vem. */
export type TetosPorParcela = ReadonlyMap<string, Dinheiro>;

const LinhasDosTetos = z.array(z.object({ parcela_id: z.uuid(), teto: z.string() }));
const LinhasTravadas = z.array(z.object({ id: z.uuid(), versao: z.number().int() }));

/** Os pedidos de excesso de multa e juros (`parcela_id` preenchido), da empresa ativa (`comTenant`). */
export class PedidosDeExcessoRepository {
  /**
   * O maior teto aprovado e não derrubado de cada parcela do título, liquidadas inclusive. Chame com o título
   * travado: decidir o pedido e editar o título o travam antes, então nada muda até o fim da transação.
   */
  async tetosVigentes(tx: Tx, titulo: TituloDaSolicitacao): Promise<TetosPorParcela> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT parcela_id, max(teto_encargos)::text AS teto
        FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.tituloId}::uuid
         AND parcela_id IS NOT NULL AND status = 'aprovada' AND teto_derrubado_em IS NULL
       GROUP BY parcela_id`;
    return new Map(
      LinhasDosTetos.parse(linhas).map((linha) => [linha.parcela_id, Dinheiro.deTexto(linha.teto)]),
    );
  }

  /**
   * O pedido pendente da parcela (`solicitacoes_aprovacao_excesso_pendente_uk`: no máximo um), `FOR NO KEY
   * UPDATE`, ou `null`. Com o título, as parcelas, a conta, o módulo e as regras já travados: depois dela só
   * o vínculo.
   */
  async travarPendente(
    tx: Tx,
    { organizacaoId, parcelaId }: ParcelaDaEmpresa,
  ): Promise<SolicitacaoTravada | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, versao FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${organizacaoId}::uuid AND parcela_id = ${parcelaId}::uuid
         AND status = 'pendente'
         FOR NO KEY UPDATE`;
    return LinhasTravadas.parse(linhas)[0] ?? null;
  }
}
