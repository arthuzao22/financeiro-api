import { z } from 'zod';
import type { Alocacao } from '../../../domain/baixas/baixa.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** O que uma movimentação pagou de uma parcela do título (D78 h). */
export interface DadosDaBaixaDoTitulo {
  /** O id da movimentação: repete-se se ela pagou mais de uma parcela do título. */
  readonly id: string;
  readonly parcelaId: string;
  readonly contaId: string;
  readonly dataEfetiva: DataDeNegocio;
  readonly alocacao: Alocacao;
  /** O que andou na conta, com a parte das outras parcelas e dos outros títulos. */
  readonly valorDaMovimentacao: Dinheiro;
  readonly pagouOutrosTitulos: boolean;
  readonly estornada: boolean;
  /** Está numa conciliação ativa. */
  readonly conciliada: boolean;
}

export const LinhaDaBaixaDoTitulo = z.object({
  id: z.uuid(),
  parcela_id: z.uuid(),
  conta_id: z.uuid(),
  data_efetiva: z.string(),
  principal: z.string(),
  multa: z.string(),
  juros: z.string(),
  desconto: z.string(),
  valor_da_movimentacao: z.string(),
  pagou_outros_titulos: z.boolean(),
  estornada: z.boolean(),
  conciliada: z.boolean(),
});

interface TituloDasBaixas {
  readonly organizacaoId: string;
  readonly id: string;
}

const parcelasDoTitulo = (titulo: TituloDasBaixas): Prisma.Sql => Prisma.sql`
  SELECT id, organizacao_id, titulo_id, numero FROM parcelas
   WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.id}::uuid`;

/** A empresa vem sempre da parcela já lida, nunca do parâmetro: ver `baixasDoTitulo`. */
const ALOCACOES_DO_TITULO = Prisma.sql`
  SELECT m.id, a.parcela_id, p.numero, m.conta_id, m.data_efetiva,
         a.principal::text AS principal, a.multa::text AS multa, a.juros::text AS juros,
         a.desconto::text AS desconto, m.valor::text AS valor_da_movimentacao,
         EXISTS (SELECT 1 FROM movimentacao_alocacoes o
                   JOIN parcelas q ON q.organizacao_id = o.organizacao_id AND q.id = o.parcela_id
                  WHERE o.organizacao_id = m.organizacao_id AND o.movimentacao_id = m.id
                    AND q.titulo_id <> p.titulo_id) AS pagou_outros_titulos,
         EXISTS (SELECT 1 FROM movimentacoes e
                  WHERE e.organizacao_id = m.organizacao_id AND e.estorno_de_id = m.id) AS estornada
    FROM do_titulo p
    JOIN movimentacao_alocacoes a ON a.organizacao_id = p.organizacao_id AND a.parcela_id = p.id
    JOIN movimentacoes m ON m.organizacao_id = a.organizacao_id AND m.id = a.movimentacao_id`;

/**
 * As baixas do título, uma linha por alocação, estornadas e de parcela cancelada inclusive. O estorno não
 * aparece porque não tem alocação. É projeção, como os anexos: nenhuma regra do livro é decidida aqui.
 *
 * As parcelas são lidas antes, à parte. Com a empresa do parâmetro em cada busca e a estatística de antes de ela
 * entrar, o banco espera 1 registro dela por tabela e relê a empresa inteira a cada baixa. Com a da linha já lida,
 * ele espera a média das empresas e procura pelo id.
 *
 * As conciliadas saem numa busca só, pelos ids já lidos: por linha, com a estatística velha, o banco relê os
 * itens da empresa a cada uma. A baixa nunca é transferência: não há outra perna a olhar.
 */
export const baixasDoTitulo = (titulo: TituloDasBaixas): Prisma.Sql => Prisma.sql`
  WITH do_titulo AS MATERIALIZED (${parcelasDoTitulo(titulo)}),
  baixas AS MATERIALIZED (${ALOCACOES_DO_TITULO})
  SELECT b.id, b.parcela_id, b.conta_id, b.data_efetiva::text AS data_efetiva, b.principal, b.multa, b.juros,
         b.desconto, b.valor_da_movimentacao, b.pagou_outros_titulos, b.estornada,
         b.id IN (SELECT i.movimentacao_id FROM conciliacao_itens i
                   WHERE i.organizacao_id = ${titulo.organizacaoId}::uuid
                     AND i.movimentacao_id = ANY(ARRAY(SELECT id FROM baixas)) AND i.ativo) AS conciliada
    FROM baixas b
   ORDER BY b.data_efetiva, b.id, b.numero, b.parcela_id`;

export function baixaDoTituloDe(linha: z.infer<typeof LinhaDaBaixaDoTitulo>): DadosDaBaixaDoTitulo {
  return {
    id: linha.id,
    parcelaId: linha.parcela_id,
    contaId: linha.conta_id,
    dataEfetiva: DataDeNegocio.deTexto(linha.data_efetiva),
    alocacao: {
      principal: Dinheiro.deTexto(linha.principal),
      multa: Dinheiro.deTexto(linha.multa),
      juros: Dinheiro.deTexto(linha.juros),
      desconto: Dinheiro.deTexto(linha.desconto),
    },
    valorDaMovimentacao: Dinheiro.deTexto(linha.valor_da_movimentacao),
    pagouOutrosTitulos: linha.pagou_outros_titulos,
    estornada: linha.estornada,
    conciliada: linha.conciliada,
  };
}
