import { z } from 'zod';
import type { AssuntoDaSolicitacao } from '../../../domain/aprovacoes/assunto-da-solicitacao.js';
import type { Aprovador } from '../../../domain/aprovacoes/nivel.js';
import type { DecisaoRegistrada } from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { FiltrosDasPendentes } from '../validators/listar-aprovacoes.validator.js';
import {
  type ChaveDaSolicitacao,
  COLUNAS_DA_SOLICITACAO,
  LinhaDaSolicitacao,
  SOLICITACAO_COM_PARCELA,
  solicitacaoDe,
  type SolicitacaoLida,
  type TituloDaSolicitacao,
} from './solicitacoes.repository.js';
import {
  LinhaDoResumo,
  PRIMEIRO_VENCIMENTO,
  resumoDe,
  type ResumoDoTituloEmAprovacao,
  type TituloEmAprovacao,
} from './titulo-em-aprovacao.repository.js';

/** A última linha da página anterior; `abertaEm` em texto, com os microssegundos do banco. */
export interface PosicaoNaCentral {
  readonly abertaEm: string;
  readonly id: string;
}

export interface LeitorNaEmpresa {
  readonly organizacaoId: string;
  readonly leitor: Aprovador;
}

export type PendentesPorAssunto = Readonly<Record<AssuntoDaSolicitacao, number>>;

/** Quantas o leitor pode decidir agora e desde quando espera a mais antiga (`null` sem nenhuma). */
export interface ResumoDasPendentes {
  readonly quantas: number;
  /** As mesmas `quantas`, separadas. */
  readonly porAssunto: PendentesPorAssunto;
  readonly maisAntiga: Date | null;
}

export interface ConsultaDePendentes extends LeitorNaEmpresa {
  readonly filtros: FiltrosDasPendentes;
  readonly quantos: number;
  readonly apos: PosicaoNaCentral | null;
}

export interface PendenteLida {
  readonly solicitacao: SolicitacaoLida;
  readonly decisoes: readonly DecisaoRegistrada[];
  readonly titulo: Pick<TituloEmAprovacao, 'criadorId' | 'editoresSensiveisIds'>;
  readonly resumo: ResumoDoTituloEmAprovacao;
  readonly posicao: PosicaoNaCentral;
}

/** O que os avisos usam (S5.6c); a descrição é do título. */
export interface SolicitacaoParaAvisos {
  readonly solicitacao: SolicitacaoLida;
  readonly decisoes: readonly DecisaoRegistrada[];
  readonly titulo: PendenteLida['titulo'] & { readonly descricao: string };
}

export interface DecisaoDoHistorico extends DecisaoRegistrada {
  readonly justificativa: string | null;
  readonly decididaEm: string;
}

export interface SolicitacaoDoHistorico {
  readonly numero: number;
  readonly solicitacao: SolicitacaoLida;
  readonly decisoes: readonly DecisaoDoHistorico[];
}

const LinhaDaDecisao = z.object({
  nivel: z.number().int(),
  usuarioId: z.uuid(),
  decisao: z.enum(['aprovar', 'rejeitar']),
});
const LinhasPendentes = z.array(
  LinhaDaSolicitacao.extend({
    aberta_em_texto: z.string(),
    criado_por: z.uuid(),
    editores_sensiveis: z.array(z.uuid()),
    decisoes: z.array(LinhaDaDecisao),
    titulo: LinhaDoResumo,
  }),
);
const LinhasDoHistorico = z.array(
  LinhaDaSolicitacao.extend({
    numero: z.number().int(),
    decisoes: z.array(
      LinhaDaDecisao.extend({ justificativa: z.string().nullable(), decididaEm: z.iso.datetime() }),
    ),
  }),
);

const LinhasParaAvisos = z.array(
  LinhaDaSolicitacao.extend({
    descricao: z.string(),
    criado_por: z.uuid(),
    editores_sensiveis: z.array(z.uuid()),
    decisoes: z.array(LinhaDaDecisao),
  }),
);

const LinhasDoResumoDasPendentes = z.array(
  z.object({ titulo: z.number().int(), excesso: z.number().int(), mais_antiga: z.date().nullable() }),
);

const SEM_PENDENTES = { titulo: 0, excesso: 0, mais_antiga: null };

const NADA = Prisma.empty;

/** As decisões da solicitação `s`, em jsonb. */
const DECISOES = Prisma.sql`(SELECT coalesce(jsonb_agg(jsonb_build_object('nivel', d.nivel, 'usuarioId', d.usuario_id,
                                                  'decisao', d.decisao)), '[]'::jsonb)
       FROM aprovacao_decisoes d
      WHERE d.organizacao_id = s.organizacao_id AND d.solicitacao_id = s.id) AS decisoes`;

/**
 * As mesmas recusas do `MotorDeAprovacao` (RN-08, D61 d, D64 n, D74 d), em SQL para a paginação não furar:
 * criador, editor, quem pediu o excesso, nível atual pelo papel ou pela pessoa, e quem já decidiu. Mudou um
 * guard, mude aqui.
 */
function quePodeDecidir({ usuarioId, papel }: Aprovador): Prisma.Sql {
  const nivel = Prisma.sql`(s.regra_snapshot -> 'niveis' -> (s.nivel_atual - 1))`;
  return Prisma.sql`t.criado_por <> ${usuarioId}::uuid
    AND NOT (${usuarioId}::uuid = ANY(t.editores_sensiveis))
    AND NOT (${usuarioId}::uuid = ANY(s.solicitantes))
    AND (${nivel} ->> 'papel' = ${papel} OR ${nivel} -> 'usuarioIds' @> to_jsonb(${usuarioId}::text))
    AND NOT EXISTS (SELECT 1 FROM aprovacao_decisoes m
                     WHERE m.organizacao_id = s.organizacao_id AND m.solicitacao_id = s.id
                       AND m.usuario_id = ${usuarioId}::uuid)`;
}

/**
 * As pendentes `s` (com o título `t`) que o leitor pode decidir agora, na empresa, do título e de excesso. O
 * status do título não entra: o banco garante que a normal pendente é de título em aprovação, e a de excesso,
 * de título aberto.
 */
function pendentesDo({ organizacaoId, leitor }: LeitorNaEmpresa): Prisma.Sql {
  return Prisma.sql`s.organizacao_id = ${organizacaoId}::uuid AND s.status = 'pendente'
         AND ${quePodeDecidir(leitor)}`;
}

function porValor({ valorMinimo: de, valorMaximo: ate }: FiltrosDasPendentes): Prisma.Sql {
  const desde = de === undefined ? NADA : Prisma.sql`AND t.valor_total >= ${de.paraDecimal()}::numeric`;
  const ateQuanto = ate === undefined ? NADA : Prisma.sql`AND t.valor_total <= ${ate.paraDecimal()}::numeric`;
  return Prisma.sql`${desde} ${ateQuanto}`;
}

function filtrosDe(filtros: FiltrosDasPendentes): Prisma.Sql {
  const { pessoaId, vencimentoAte } = filtros;
  const pessoa = pessoaId === undefined ? NADA : Prisma.sql`AND t.pessoa_id = ${pessoaId}::uuid`;
  const vencimento =
    vencimentoAte === undefined
      ? NADA
      : Prisma.sql`AND EXISTS (SELECT 1 FROM parcelas pv
          WHERE pv.organizacao_id = t.organizacao_id AND pv.titulo_id = t.id
            AND pv.status <> 'cancelada' AND pv.vencimento <= ${vencimentoAte}::date)`;
  return Prisma.sql`${pessoa} ${vencimento} ${porValor(filtros)}`;
}

function depoisDe(apos: PosicaoNaCentral | null): Prisma.Sql {
  if (apos === null) return NADA;
  return Prisma.sql`AND (s.created_at, s.id) > (${apos.abertaEm}::timestamptz, ${apos.id}::uuid)`;
}

/**
 * Leituras da central (S5.5c), na empresa ativa (`comTenant`), e as dos avisos e do resumo (S5.6), em
 * `comSistema`, onde o RLS não separa as empresas: toda consulta filtra `organizacao_id`. Cada uma num comando
 * só: solicitação, título e decisões são do mesmo instante.
 */
export class CentralDeAprovacoesRepository {
  /** Mais antiga primeiro; os índices parciais das pendentes limitam a varredura às da empresa. */
  async pendentes(tx: Tx, consulta: ConsultaDePendentes): Promise<PendenteLida[]> {
    const { filtros, quantos, apos } = consulta;
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS_DA_SOLICITACAO},
             to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS aberta_em_texto,
             t.criado_por, t.editores_sensiveis,
             ${DECISOES},
             jsonb_build_object('id', t.id, 'descricao', t.descricao, 'status', t.status,
                                'pessoa_id', p.id, 'pessoa_nome', p.nome,
                                'valor_total', t.valor_total::text,
                                'primeiro_vencimento', ${PRIMEIRO_VENCIMENTO}) AS titulo
        FROM ${SOLICITACAO_COM_PARCELA}
        JOIN titulos t ON t.organizacao_id = s.organizacao_id AND t.id = s.titulo_id
        JOIN pessoas p ON p.organizacao_id = t.organizacao_id AND p.id = t.pessoa_id
       WHERE ${pendentesDo(consulta)}
         ${filtrosDe(filtros)} ${depoisDe(apos)}
       ORDER BY s.created_at, s.id
       LIMIT ${quantos}`;
    return LinhasPendentes.parse(linhas).map((linha) => ({
      solicitacao: solicitacaoDe(linha),
      decisoes: linha.decisoes,
      titulo: { criadorId: linha.criado_por, editoresSensiveisIds: linha.editores_sensiveis },
      resumo: resumoDe(linha.titulo),
      posicao: { abertaEm: linha.aberta_em_texto, id: linha.id },
    }));
  }

  /** O total de `pendentes` sem filtro, para o resumo diário (S5.6e, em `comSistema`): a mesma condição. */
  async resumir(tx: Tx, consulta: LeitorNaEmpresa): Promise<ResumoDasPendentes> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT (count(*) - count(s.parcela_id))::int AS titulo, count(s.parcela_id)::int AS excesso,
             min(s.created_at) AS mais_antiga
        FROM solicitacoes_aprovacao s
        JOIN titulos t ON t.organizacao_id = s.organizacao_id AND t.id = s.titulo_id
       WHERE ${pendentesDo(consulta)}`;
    const [linha] = LinhasDoResumoDasPendentes.parse(linhas);
    const { titulo, excesso, mais_antiga: maisAntiga } = linha ?? SEM_PENDENTES;
    return { quantas: titulo + excesso, porAssunto: { titulo, excesso }, maisAntiga };
  }

  /** Em qualquer status; `null` se não é desta empresa. */
  async paraAvisos(tx: Tx, chave: ChaveDaSolicitacao): Promise<SolicitacaoParaAvisos | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS_DA_SOLICITACAO},
             t.descricao, t.criado_por, t.editores_sensiveis, ${DECISOES}
        FROM ${SOLICITACAO_COM_PARCELA}
        JOIN titulos t ON t.organizacao_id = s.organizacao_id AND t.id = s.titulo_id
       WHERE s.organizacao_id = ${chave.organizacaoId}::uuid AND s.id = ${chave.id}::uuid`;
    const [linha] = LinhasParaAvisos.parse(linhas);
    if (linha === undefined) return null;
    const { descricao, criado_por: criadorId, editores_sensiveis: editoresSensiveisIds, decisoes } = linha;
    return {
      solicitacao: solicitacaoDe(linha),
      decisoes,
      titulo: { descricao, criadorId, editoresSensiveisIds },
    };
  }

  /** Todas as solicitações do título, da última para a primeira, com as decisões na ordem em que saíram. */
  async historico(tx: Tx, titulo: TituloDaSolicitacao): Promise<SolicitacaoDoHistorico[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS_DA_SOLICITACAO},
             s.numero,
             (SELECT coalesce(jsonb_agg(jsonb_build_object(
                        'nivel', d.nivel, 'usuarioId', d.usuario_id, 'decisao', d.decisao,
                        'justificativa', d.justificativa,
                        'decididaEm', to_char(d.created_at AT TIME ZONE 'UTC',
                                              'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
                        ORDER BY d.created_at, d.id), '[]'::jsonb)
                FROM aprovacao_decisoes d
               WHERE d.organizacao_id = s.organizacao_id AND d.solicitacao_id = s.id) AS decisoes
        FROM ${SOLICITACAO_COM_PARCELA}
       WHERE s.organizacao_id = ${titulo.organizacaoId}::uuid AND s.titulo_id = ${titulo.tituloId}::uuid
       ORDER BY s.numero DESC`;
    return LinhasDoHistorico.parse(linhas).map((linha) => ({
      numero: linha.numero,
      solicitacao: solicitacaoDe(linha),
      decisoes: linha.decisoes,
    }));
  }
}
