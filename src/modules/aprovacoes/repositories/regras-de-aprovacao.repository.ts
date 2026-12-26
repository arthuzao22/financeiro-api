import { z } from 'zod';
import type { DadosDoNivel } from '../../../domain/aprovacoes/nivel.js';
import type { CondicoesDaRegra, DadosDaRegra } from '../../../domain/aprovacoes/regra-de-aprovacao.js';
import { PAPEIS } from '../../../domain/permissoes/catalogo.js';
import { TIPOS_DO_TITULO } from '../../../domain/titulos/titulo.maquina.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';

/** Uma regra de aprovação da empresa, como gravada, com os níveis em ordem. */
export interface RegraGravada extends DadosDaRegra {
  readonly versao: number;
}

export interface ChaveDaRegra {
  readonly organizacaoId: string;
  readonly id: string;
}

export interface ConsultaDeRegras {
  readonly organizacaoId: string;
  readonly ativo?: boolean | undefined;
}

export interface EscritaDaRegra {
  readonly organizacaoId: string;
  /** Na criação, `versao: 1`; na alteração, a versão lida (trava otimista). */
  readonly regra: RegraGravada;
}

/** Chave da trava que põe em fila as criações da mesma empresa (teto de regras). */
const TRAVA_DA_CRIACAO = 'regras_aprovacao';

const LinhaDasCondicoes = z.object({
  id: z.uuid(),
  nome: z.string(),
  prioridade: z.number().int(),
  ativo: z.boolean(),
  tipo_titulo: z.enum(TIPOS_DO_TITULO),
  valor_minimo: z.string().nullable(),
  valor_maximo: z.string().nullable(),
  categoria_ids: z.array(z.uuid()),
  centro_custo_ids: z.array(z.uuid()),
});
const LinhasDasCondicoes = z.array(LinhaDasCondicoes);
const LinhasDaRegra = z.array(
  LinhaDasCondicoes.extend({
    versao: z.number().int(),
    niveis: z.array(
      z.object({
        ordem: z.number().int(),
        aprovacoesMinimas: z.number().int(),
        usuarioIds: z.array(z.uuid()),
        papel: z.enum(PAPEIS).nullable(),
      }),
    ),
  }),
);
const LinhasTravadas = z.array(z.object({ id: z.uuid() }));
const LinhasDeContagem = z.array(z.object({ total: z.number().int() }));

const COLUNAS_DAS_CONDICOES = Prisma.sql`
         r.id, r.nome, r.prioridade, r.ativo, r.tipo_titulo, r.valor_minimo::text AS valor_minimo,
         r.valor_maximo::text AS valor_maximo, r.categoria_ids, r.centro_custo_ids`;

/** Sem os níveis: com muitas regras e aprovadores, eles são quase todo o custo da leitura. */
const SELECT_CONDICOES = Prisma.sql`SELECT ${COLUNAS_DAS_CONDICOES} FROM regras_aprovacao r`;

/** Regra e níveis no mesmo comando: leitura sem trava nunca mistura duas versões. */
const SELECT_REGRA = Prisma.sql`
  SELECT ${COLUNAS_DAS_CONDICOES}, r.versao,
         (SELECT coalesce(jsonb_agg(jsonb_build_object(
                   'ordem', n.ordem, 'aprovacoesMinimas', n.aprovacoes_minimas,
                   'usuarioIds', to_jsonb(n.aprovadores_usuario_ids), 'papel', n.aprovadores_papel)
                   ORDER BY n.ordem), '[]'::jsonb)
            FROM regra_niveis n
           WHERE n.organizacao_id = r.organizacao_id AND n.regra_id = r.id) AS niveis
    FROM regras_aprovacao r`;

function condicoesDe(linha: z.infer<typeof LinhaDasCondicoes>): CondicoesDaRegra {
  return {
    id: linha.id,
    nome: linha.nome,
    prioridade: linha.prioridade,
    ativo: linha.ativo,
    tipoTitulo: linha.tipo_titulo,
    valorMinimo: linha.valor_minimo === null ? null : Dinheiro.deTexto(linha.valor_minimo),
    valorMaximo: linha.valor_maximo === null ? null : Dinheiro.deTexto(linha.valor_maximo),
    categoriaIds: linha.categoria_ids,
    centroDeCustoIds: linha.centro_custo_ids,
  };
}

function deLinha(linha: z.infer<typeof LinhasDaRegra>[number]): RegraGravada {
  return { ...condicoesDe(linha), versao: linha.versao, niveis: linha.niveis };
}

/**
 * Regras de aprovação da empresa ativa (`comTenant`; `docs/02` §5.10). Sem DELETE da regra: ela é
 * desativada. Os níveis não têm UPDATE: editar troca todos (DELETE + INSERT), e um gatilho confere no
 * COMMIT que ficaram 1..n.
 */
export class RegrasDeAprovacaoRepository {
  /** Maior prioridade primeiro; no empate, a mais antiga (id). */
  async listar(tx: Tx, consulta: ConsultaDeRegras): Promise<RegraGravada[]> {
    const ativo = consulta.ativo === undefined ? Prisma.empty : Prisma.sql`AND r.ativo = ${consulta.ativo}`;
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_REGRA}
      WHERE r.organizacao_id = ${consulta.organizacaoId}::uuid ${ativo}
      ORDER BY r.prioridade DESC, r.id`;
    return LinhasDaRegra.parse(linhas).map(deLinha);
  }

  async obter(tx: Tx, chave: ChaveDaRegra): Promise<RegraGravada | null> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_REGRA}
      WHERE r.organizacao_id = ${chave.organizacaoId}::uuid AND r.id = ${chave.id}::uuid`;
    const [linha] = LinhasDaRegra.parse(linhas);
    return linha === undefined ? null : deLinha(linha);
  }

  /**
   * Trava a regra (`FOR NO KEY UPDATE`) e só então a lê, em outro comando: num comando só, quem
   * esperou a trava veria os níveis de antes da espera.
   */
  async travar(tx: Tx, chave: ChaveDaRegra): Promise<RegraGravada | null> {
    const travadas = await tx.$queryRaw<unknown[]>`
      SELECT id FROM regras_aprovacao
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid
         FOR NO KEY UPDATE`;
    return LinhasTravadas.parse(travadas).length === 0 ? null : this.obter(tx, chave);
  }

  /**
   * Trava todas as ativas (`FOR SHARE`, por id) e só então as lê, em outro comando, como `travar`:
   * espera a edição em curso e segura a próxima até o fim da transação (S5.4). Só devolve as travadas.
   */
  async travarAtivas(tx: Tx, organizacaoId: string): Promise<RegraGravada[]> {
    const ids = await this.travarIdsDasAtivas(tx, organizacaoId);
    if (ids.length === 0) return [];
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_REGRA}
      WHERE r.organizacao_id = ${organizacaoId}::uuid AND r.id = ANY(${ids}::uuid[])
      ORDER BY r.id`;
    return LinhasDaRegra.parse(linhas).map(deLinha);
  }

  /** As mesmas travas de `travarAtivas`, lendo só as condições: para quem não usa os níveis. */
  async travarCondicoesDasAtivas(tx: Tx, organizacaoId: string): Promise<CondicoesDaRegra[]> {
    const ids = await this.travarIdsDasAtivas(tx, organizacaoId);
    if (ids.length === 0) return [];
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_CONDICOES}
      WHERE r.organizacao_id = ${organizacaoId}::uuid AND r.id = ANY(${ids}::uuid[])
      ORDER BY r.id`;
    return LinhasDasCondicoes.parse(linhas).map(condicoesDe);
  }

  /** As condições das ativas, sem trava: só para consulta. */
  async lerCondicoesDasAtivas(tx: Tx, organizacaoId: string): Promise<CondicoesDaRegra[]> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_CONDICOES}
      WHERE r.organizacao_id = ${organizacaoId}::uuid AND r.ativo
      ORDER BY r.id`;
    return LinhasDasCondicoes.parse(linhas).map(condicoesDe);
  }

  /** Põe em fila, até o fim da transação, as criações da empresa: a contagem não corre. */
  async travarCriacao(tx: Tx, organizacaoId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DA_CRIACAO}), hashtext(${organizacaoId}::uuid::text))`;
  }

  /** Ativas e inativas. */
  async contar(tx: Tx, organizacaoId: string): Promise<number> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT count(*)::int AS total FROM regras_aprovacao WHERE organizacao_id = ${organizacaoId}::uuid`;
    return LinhasDeContagem.parse(linhas)[0]?.total ?? 0;
  }

  /** A regra (nasce na `versao` 1) e os níveis. */
  async criar(tx: Tx, escrita: EscritaDaRegra): Promise<void> {
    const { organizacaoId, regra } = escrita;
    await tx.$executeRaw`
      INSERT INTO regras_aprovacao (id, organizacao_id, nome, prioridade, ativo, tipo_titulo, valor_minimo,
                                    valor_maximo, categoria_ids, centro_custo_ids)
      VALUES (${regra.id}::uuid, ${organizacaoId}::uuid, ${regra.nome}, ${regra.prioridade}, ${regra.ativo},
              ${regra.tipoTitulo}, ${regra.valorMinimo?.paraDecimal() ?? null}::numeric,
              ${regra.valorMaximo?.paraDecimal() ?? null}::numeric, ${[...regra.categoriaIds]}::uuid[],
              ${[...regra.centroDeCustoIds]}::uuid[])`;
    await this.inserirNiveis(tx, escrita);
  }

  /** Os campos da regra, subindo a `versao`; `false` se a versão mudou desde a leitura. */
  async atualizar(tx: Tx, escrita: EscritaDaRegra): Promise<boolean> {
    const { organizacaoId, regra } = escrita;
    const alteradas = await tx.$executeRaw`
      UPDATE regras_aprovacao
         SET nome = ${regra.nome}, prioridade = ${regra.prioridade}, ativo = ${regra.ativo},
             valor_minimo = ${regra.valorMinimo?.paraDecimal() ?? null}::numeric,
             valor_maximo = ${regra.valorMaximo?.paraDecimal() ?? null}::numeric,
             categoria_ids = ${[...regra.categoriaIds]}::uuid[],
             centro_custo_ids = ${[...regra.centroDeCustoIds]}::uuid[],
             versao = versao + 1, updated_at = now()
       WHERE organizacao_id = ${organizacaoId}::uuid AND id = ${regra.id}::uuid AND versao = ${regra.versao}`;
    return alteradas === 1;
  }

  /** Troca os níveis inteiros. Só com a regra travada, na transação que sobe a `versao` dela. */
  async trocarNiveis(tx: Tx, escrita: EscritaDaRegra): Promise<void> {
    await tx.$executeRaw`
      DELETE FROM regra_niveis
       WHERE organizacao_id = ${escrita.organizacaoId}::uuid AND regra_id = ${escrita.regra.id}::uuid`;
    await this.inserirNiveis(tx, escrita);
  }

  private async travarIdsDasAtivas(tx: Tx, organizacaoId: string): Promise<string[]> {
    const travadas = await tx.$queryRaw<unknown[]>`
      SELECT id FROM regras_aprovacao
       WHERE organizacao_id = ${organizacaoId}::uuid AND ativo
       ORDER BY id
         FOR SHARE`;
    return LinhasTravadas.parse(travadas).map((linha) => linha.id);
  }

  private async inserirNiveis(tx: Tx, { organizacaoId, regra }: EscritaDaRegra): Promise<void> {
    const linhaDe = (nivel: DadosDoNivel): Prisma.RegraNivelCreateManyInput => ({
      id: novoUuidV7(),
      organizacaoId,
      regraId: regra.id,
      ordem: nivel.ordem,
      aprovacoesMinimas: nivel.aprovacoesMinimas,
      aprovadoresUsuarioIds: [...nivel.usuarioIds],
      aprovadoresPapel: nivel.papel,
    });
    await tx.regraNivel.createMany({ data: regra.niveis.map(linhaDe) });
  }
}
