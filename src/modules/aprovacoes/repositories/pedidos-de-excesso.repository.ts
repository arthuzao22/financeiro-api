import { z } from 'zod';
import type { ExcessoPedido } from '../../../domain/aprovacoes/excesso-pedido.js';
import type { DadosDoNivel } from '../../../domain/aprovacoes/nivel.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { convertendoForaDoLimite } from '../../../infra/sqlstate/valor-fora-do-limite.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import {
  RetratoGravado,
  type SolicitacaoTravada,
  type TituloDaSolicitacao,
} from './solicitacoes.repository.js';

export interface ParcelaDaEmpresa {
  readonly organizacaoId: string;
  readonly parcelaId: string;
}

export interface ParcelasDaEmpresa {
  readonly organizacaoId: string;
  readonly parcelaIds: readonly string[];
}

export interface TitulosDasSolicitacoes {
  readonly organizacaoId: string;
  readonly tituloIds: readonly string[];
}

/** O teto de multa e juros que vale em cada parcela; a parcela sem teto não vem. */
export type TetosPorParcela = ReadonlyMap<string, Dinheiro>;

/** Quem decide o pedido: a regra e os níveis, com o retrato a gravar. */
export interface AlcadaDoExcesso {
  readonly regra: { readonly id: string; readonly nome: string };
  readonly niveis: readonly DadosDoNivel[];
  /** O `regra_snapshot` em JSON; o da aprovação anterior é cópia exata, que o banco confere. */
  readonly retrato: string;
}

export interface QuemPede extends TituloDaSolicitacao, ParcelaDaEmpresa {
  /** O da sessão. */
  readonly usuarioId: string;
}

export interface NovoPedidoDeExcesso extends TituloDaSolicitacao, ParcelaDaEmpresa {
  readonly id: string;
  readonly alcada: AlcadaDoExcesso;
  readonly valores: ExcessoPedido;
  /** `quemPediu` e, por último, quem pede agora. */
  readonly solicitantes: readonly string[];
}

const VIGENTES = Prisma.sql`status = 'aprovada' AND teto_derrubado_em IS NULL`;
const PENDENTES = Prisma.sql`status = 'pendente'`;

const LinhasDosTetos = z.array(z.object({ parcela_id: z.uuid(), teto: z.string() }));
const LinhasTravadas = z.array(z.object({ id: z.uuid(), versao: z.number().int() }));

const LinhasDoRetrato = z.array(z.object({ regra: RetratoGravado, retrato: z.string() }));
const LinhasDePessoas = z.array(z.object({ pessoa: z.uuid() }));
const LinhasInseridas = z.array(z.object({ numero: z.number().int() }));

/** Os pedidos de excesso de multa e juros (`parcela_id` preenchido), da empresa ativa (`comTenant`). */
export class PedidosDeExcessoRepository {
  /**
   * O maior teto aprovado e não derrubado de cada parcela dos títulos, liquidadas inclusive. Só lê. Para
   * gravar, chame com os títulos travados: decidir o pedido e editar o título o travam antes, então nada muda
   * até o fim da transação. A prévia da baixa chama sem trava.
   */
  async tetosVigentes(tx: Tx, titulos: TitulosDasSolicitacoes): Promise<TetosPorParcela> {
    return this.tetos(tx, titulos, VIGENTES);
  }

  /** O teto do pedido pendente de cada parcela do título (D77 a). Chame com o título travado. */
  async tetosPendentes(tx: Tx, { organizacaoId, tituloId }: TituloDaSolicitacao): Promise<TetosPorParcela> {
    return this.tetos(tx, { organizacaoId, tituloIds: [tituloId] }, PENDENTES);
  }

  /** O pedido pendente da parcela, travado como em `travarPendentes`, ou `null`. */
  async travarPendente(
    tx: Tx,
    { organizacaoId, parcelaId }: ParcelaDaEmpresa,
  ): Promise<SolicitacaoTravada | null> {
    const [pendente = null] = await this.travarPendentes(tx, { organizacaoId, parcelaIds: [parcelaId] });
    return pendente;
  }

  /**
   * Os pedidos pendentes das parcelas (`solicitacoes_aprovacao_excesso_pendente_uk`: no máximo um em cada),
   * `FOR NO KEY UPDATE` por id, a ordem da decisão em lote. Com os títulos, as parcelas, a conta, o módulo e
   * as regras já travados: depois deles só o vínculo.
   */
  async travarPendentes(tx: Tx, parcelas: ParcelasDaEmpresa): Promise<SolicitacaoTravada[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, versao FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${parcelas.organizacaoId}::uuid
         AND parcela_id = ANY(${[...parcelas.parcelaIds]}::uuid[]) AND status = 'pendente'
       ORDER BY id
         FOR NO KEY UPDATE`;
    return LinhasTravadas.parse(linhas);
  }

  /**
   * A alçada da última solicitação do título, fora os pedidos de excesso, se foi aprovada; senão `null`. É a
   * única cópia que o banco aceita no lugar da regra ativa, e só em título com `aprovado_em` (D72 c, D77 c).
   */
  async alcadaDaUltimaAprovacao(tx: Tx, titulo: TituloDaSolicitacao): Promise<AlcadaDoExcesso | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT u.regra_snapshot AS regra, u.regra_snapshot::text AS retrato
        FROM (SELECT status, regra_snapshot FROM solicitacoes_aprovacao
               WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.tituloId}::uuid
                 AND parcela_id IS NULL
               ORDER BY numero DESC LIMIT 1) u
       WHERE u.status = 'aprovada'`;
    const [linha] = LinhasDoRetrato.parse(linhas);
    if (linha === undefined) return null;
    const { id, nome, niveis } = linha.regra;
    return { regra: { id, nome }, niveis, retrato: linha.retrato };
  }

  /**
   * Quem mais não pode decidir o pedido que se abre agora (D74 d, D76 e, D77 g), sem quem pede e sem repetir.
   * A MESMA conta de `solicitacoes_aprovacao_abrir` (migration 08d-4), que recusa outra lista: mudou lá, muda
   * aqui. As datas ficam no SQL, porque o `Date` perde os microssegundos. Chame com o título travado, em
   * comando próprio.
   */
  async quemPediu(tx: Tx, { organizacaoId, tituloId, parcelaId, usuarioId }: QuemPede): Promise<string[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      WITH ultimos AS (
        SELECT DISTINCT ON (s.parcela_id)
               s.parcela_id, s.status, s.solicitantes, s.updated_at AS encerrado_em,
               p.updated_at AS trocada_em
          FROM solicitacoes_aprovacao s
          JOIN parcelas p ON p.organizacao_id = s.organizacao_id AND p.id = s.parcela_id
         WHERE s.organizacao_id = ${organizacaoId}::uuid AND s.titulo_id = ${tituloId}::uuid
           AND (s.parcela_id = ${parcelaId}::uuid OR p.status = 'cancelada')
         ORDER BY s.parcela_id, s.numero DESC
      ), herdados AS (
        SELECT u.solicitantes FROM ultimos u
         WHERE u.status NOT IN ('aprovada', 'rejeitada')
           AND (u.parcela_id = ${parcelaId}::uuid
                OR NOT EXISTS (SELECT 1 FROM solicitacoes_aprovacao d
                                WHERE d.organizacao_id = ${organizacaoId}::uuid
                                  AND d.titulo_id = ${tituloId}::uuid AND d.parcela_id = ${parcelaId}::uuid
                                  AND d.status IN ('aprovada', 'rejeitada')
                                  AND d.solicitantes @> u.solicitantes
                                  AND d.created_at > u.encerrado_em AND d.created_at > u.trocada_em))
      )
      SELECT DISTINCT x.pessoa
        FROM (SELECT unnest(h.solicitantes) AS pessoa FROM herdados h) x
       WHERE x.pessoa <> ${usuarioId}::uuid
       ORDER BY x.pessoa`;
    return LinhasDePessoas.parse(linhas).map((linha) => linha.pessoa);
  }

  /**
   * Nasce `pendente` no 1º nível; devolve o número, seguinte ao da última solicitação do título. As datas são
   * do banco: `zflow_app` não as envia (08d-5). Chame com o título e a regra travados e sem outro pendente na
   * parcela.
   * Teto acumulado que não cabe em `numeric(15,2)` → 422 `teto_fora_do_limite`.
   */
  async inserir(tx: Tx, novo: NovoPedidoDeExcesso): Promise<number> {
    const linhas = await convertendoForaDoLimite(
      async () => this.gravar(tx, novo),
      () => new ErroRegra('teto_fora_do_limite'),
    );
    const [inserida] = LinhasInseridas.parse(linhas);
    if (inserida === undefined) throw new Error('Pedido de excesso não gravado.');
    return inserida.numero;
  }

  private async gravar(tx: Tx, novo: NovoPedidoDeExcesso): Promise<unknown[]> {
    const { organizacaoId, tituloId, alcada, valores } = novo;
    return tx.$queryRaw<unknown[]>`
      INSERT INTO solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                          motivo, nivel_atual, status, parcela_id, teto_encargos,
                                          limite_encargos, previsto_encargos, solicitantes)
      VALUES (${novo.id}::uuid, ${organizacaoId}::uuid, ${tituloId}::uuid,
              (SELECT coalesce(max(s.numero), 0) + 1 FROM solicitacoes_aprovacao s
                WHERE s.organizacao_id = ${organizacaoId}::uuid AND s.titulo_id = ${tituloId}::uuid),
              ${alcada.regra.id}::uuid, ${alcada.retrato}::jsonb, 'excesso_na_baixa', 1, 'pendente',
              ${novo.parcelaId}::uuid, ${valores.teto.paraDecimal()}::numeric,
              ${valores.limite.paraDecimal()}::numeric, ${valores.previsto.paraDecimal()}::numeric,
              ${[...novo.solicitantes]}::uuid[])
      RETURNING numero`;
  }

  private async tetos(tx: Tx, titulos: TitulosDasSolicitacoes, quais: Prisma.Sql): Promise<TetosPorParcela> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT parcela_id, max(teto_encargos)::text AS teto
        FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${titulos.organizacaoId}::uuid
         AND titulo_id = ANY(${[...titulos.tituloIds]}::uuid[]) AND parcela_id IS NOT NULL AND ${quais}
       GROUP BY parcela_id`;
    return new Map(
      LinhasDosTetos.parse(linhas).map((linha) => [linha.parcela_id, Dinheiro.deTexto(linha.teto)]),
    );
  }
}
