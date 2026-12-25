import { z } from 'zod';
import type { DadosDoNivel } from '../../../domain/aprovacoes/nivel.js';
import {
  STATUS_DA_SOLICITACAO,
  type StatusDaSolicitacao,
} from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import { PAPEIS } from '../../../domain/permissoes/catalogo.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { EXCESSO, excessoDe, type ExcessoLido, LinhaDoExcesso, PARCELA_DO_EXCESSO } from './excesso-lido.js';

/** O título dono da solicitação, na empresa ativa. */
export interface TituloDaSolicitacao {
  readonly organizacaoId: string;
  readonly tituloId: string;
}

/** A solicitação pendente travada, na versão lida na trava. */
export interface SolicitacaoTravada {
  readonly id: string;
  readonly versao: number;
}

/** Por que a solicitação abre (`solicitacoes_aprovacao_motivo_ck`); o banco confere com o histórico. */
export const MOTIVOS_DA_ABERTURA = ['criacao', 'alteracao', 'reenvio', 'reaplicacao'] as const;
export type MotivoDaAbertura = (typeof MOTIVOS_DA_ABERTURA)[number];

/** Os que se leem: os da abertura e o pedido de excesso de multa e juros de uma parcela (D74 d). */
export const MOTIVOS_DA_SOLICITACAO = [...MOTIVOS_DA_ABERTURA, 'excesso_na_baixa'] as const;
export type MotivoDaSolicitacao = (typeof MOTIVOS_DA_SOLICITACAO)[number];

/** O `regra_snapshot` (jsonb). */
export type RetratoDaSolicitacao = Readonly<Record<string, DadoAuditado>>;

export interface NovaSolicitacao extends TituloDaSolicitacao {
  readonly id: string;
  readonly regraId: string;
  readonly retrato: RetratoDaSolicitacao;
  readonly motivo: MotivoDaAbertura;
}

export type NovaDispensada = Pick<NovaSolicitacao, 'id' | 'organizacaoId' | 'tituloId' | 'motivo'>;

export interface ChaveDaSolicitacao {
  readonly organizacaoId: string;
  readonly id: string;
}

/** Vários registros da mesma empresa (uma decisão ou um lote), num comando só. */
export interface IdsNaEmpresa {
  readonly organizacaoId: string;
  readonly ids: readonly string[];
}

/** Por onde a aprovação corre: o retrato da regra e o nível atual. */
export interface AlcadaDaSolicitacao {
  readonly regra: { readonly id: string; readonly nome: string };
  readonly niveis: readonly DadosDoNivel[];
  readonly nivelAtual: number;
}

export interface SolicitacaoLida {
  readonly id: string;
  readonly versao: number;
  readonly tituloId: string;
  readonly status: StatusDaSolicitacao;
  readonly motivo: MotivoDaSolicitacao;
  readonly abertaEm: Date;
  /** `null` só na dispensa sem regra (D61 f); a pendente sempre tem. */
  readonly alcada: AlcadaDaSolicitacao | null;
  /** Só no pedido de excesso de multa e juros; `null` na solicitação do título. */
  readonly excesso: ExcessoLido | null;
}

/** O que se lê do `regra_snapshot`. */
export const RetratoGravado = z.object({
  id: z.uuid(),
  nome: z.string(),
  niveis: z.array(
    z.object({
      ordem: z.number().int(),
      aprovacoesMinimas: z.number().int(),
      usuarioIds: z.array(z.uuid()),
      papel: z.enum(PAPEIS).nullable(),
    }),
  ),
});
/** As colunas que viram `SolicitacaoLida`; outras consultas do módulo acrescentam as delas. */
export const LinhaDaSolicitacao = z.object({
  id: z.uuid(),
  versao: z.number().int(),
  titulo_id: z.uuid(),
  status: z.enum(STATUS_DA_SOLICITACAO),
  motivo: z.enum(MOTIVOS_DA_SOLICITACAO),
  created_at: z.date(),
  nivel_atual: z.number().int().nullable(),
  regra_snapshot: RetratoGravado.nullable(),
  excesso: LinhaDoExcesso.nullable(),
});
type LinhaDaSolicitacao = z.infer<typeof LinhaDaSolicitacao>;

/** As colunas de `LinhaDaSolicitacao`, de `SOLICITACAO_COM_PARCELA`. */
export const COLUNAS_DA_SOLICITACAO = Prisma.sql`s.id, s.versao, s.titulo_id, s.status, s.motivo, s.created_at,
       s.nivel_atual, s.regra_snapshot, ${EXCESSO}`;
/** A solicitação `s` e, no excesso, a parcela dela. */
export const SOLICITACAO_COM_PARCELA = Prisma.sql`solicitacoes_aprovacao s ${PARCELA_DO_EXCESSO}`;

function alcadaDe({ regra_snapshot, nivel_atual }: LinhaDaSolicitacao): AlcadaDaSolicitacao | null {
  if (regra_snapshot === null || nivel_atual === null) return null;
  const { id, nome, niveis } = regra_snapshot;
  return { regra: { id, nome }, niveis, nivelAtual: nivel_atual };
}

export function solicitacaoDe(linha: LinhaDaSolicitacao): SolicitacaoLida {
  return {
    id: linha.id,
    versao: linha.versao,
    tituloId: linha.titulo_id,
    status: linha.status,
    motivo: linha.motivo,
    abertaEm: linha.created_at,
    alcada: alcadaDe(linha),
    excesso: excessoDe(linha.excesso),
  };
}

const LinhasDoDono = z.array(z.object({ titulo_id: z.uuid() }));
const LinhasInseridas = z.array(z.object({ numero: z.number().int() }));
const LinhasTravadas = z.array(z.object({ id: z.uuid(), versao: z.number().int() }));

/** Solicitações de aprovação da empresa ativa (`comTenant`). Sem DELETE; o status só pelo executor. */
export class SolicitacoesRepository {
  /**
   * Nasce `pendente` no 1º nível, com o número seguinte ao da última do título; devolve o número. O
   * banco confere o número, o motivo e se o retrato é o da regra viva. Chame com o título travado (ou
   * recém-inserido) e a regra travada.
   */
  async inserir(tx: Tx, nova: NovaSolicitacao): Promise<number> {
    const { organizacaoId, tituloId } = nova;
    const linhas = await tx.$queryRaw<unknown[]>`
      INSERT INTO solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, regra_id, regra_snapshot,
                                          motivo, nivel_atual, status)
      VALUES (${nova.id}::uuid, ${organizacaoId}::uuid, ${tituloId}::uuid,
              (SELECT coalesce(max(s.numero), 0) + 1 FROM solicitacoes_aprovacao s
                WHERE s.organizacao_id = ${organizacaoId}::uuid AND s.titulo_id = ${tituloId}::uuid),
              ${nova.regraId}::uuid, ${JSON.stringify(nova.retrato)}::jsonb, ${nova.motivo}, 1, 'pendente')
      RETURNING numero`;
    const [inserida] = LinhasInseridas.parse(linhas);
    if (inserida === undefined) throw new Error('Solicitação de aprovação não gravada.');
    return inserida.numero;
  }

  /**
   * Nasce `dispensada`, sem regra, retrato nem nível (D61 f); devolve o número. O banco só aceita com o
   * título `rejeitado`, mas **não** confere se existe regra aplicável (D64 k): isso é de quem chama.
   */
  async inserirDispensada(tx: Tx, nova: NovaDispensada): Promise<number> {
    const { organizacaoId, tituloId } = nova;
    const linhas = await tx.$queryRaw<unknown[]>`
      INSERT INTO solicitacoes_aprovacao (id, organizacao_id, titulo_id, numero, motivo, status)
      VALUES (${nova.id}::uuid, ${organizacaoId}::uuid, ${tituloId}::uuid,
              (SELECT coalesce(max(s.numero), 0) + 1 FROM solicitacoes_aprovacao s
                WHERE s.organizacao_id = ${organizacaoId}::uuid AND s.titulo_id = ${tituloId}::uuid),
              ${nova.motivo}, 'dispensada')
      RETURNING numero`;
    const [inserida] = LinhasInseridas.parse(linhas);
    if (inserida === undefined) throw new Error('Dispensa da aprovação não gravada.');
    return inserida.numero;
  }

  /**
   * Confere agora (não no COMMIT) se o status do título combina com a última solicitação: a recusa
   * sai aqui, no comando, com a mensagem do gatilho. Depois da última escrita nos dois: daqui ao fim da
   * transação a conferência passa a ser por comando.
   */
  async conferirCoerencia(tx: Tx): Promise<void> {
    await tx.$executeRaw`
      SET CONSTRAINTS titulos_aprovacao_coerente, solicitacoes_aprovacao_coerente IMMEDIATE`;
  }

  /**
   * A pendente do título, `FOR NO KEY UPDATE`, ou `null`. Nunca o excesso de uma parcela
   * (`parcela_id`), que pode estar pendente ao mesmo tempo. No máximo uma
   * (`solicitacoes_aprovacao_pendente_uk`, o índice que esta consulta usa). Chame com o título já
   * travado: é a última trava da ordem título → parcelas → solicitação.
   * `FOR UPDATE` esperaria a FK de uma decisão em curso, que espera o título: travamento mútuo.
   */
  async travarPendente(tx: Tx, titulo: TituloDaSolicitacao): Promise<SolicitacaoTravada | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, versao FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.tituloId}::uuid
         AND status = 'pendente' AND parcela_id IS NULL
         FOR NO KEY UPDATE`;
    return LinhasTravadas.parse(linhas)[0] ?? null;
  }

  /**
   * Os pedidos de excesso pendentes do título (um por parcela, no máximo), `FOR NO KEY UPDATE`, por id.
   * Chame com o título já travado, como `travarPendente`.
   */
  async travarExcessosPendentes(tx: Tx, titulo: TituloDaSolicitacao): Promise<SolicitacaoTravada[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, versao FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.tituloId}::uuid
         AND status = 'pendente' AND parcela_id IS NOT NULL
       ORDER BY id
         FOR NO KEY UPDATE`;
    return LinhasTravadas.parse(linhas);
  }

  /**
   * Os títulos donos, sem trava (nunca mudam) e sem repetir: são eles que se travam primeiro. A
   * solicitação que não é desta empresa não traz título.
   */
  async titulosDonos(tx: Tx, { organizacaoId, ids }: IdsNaEmpresa): Promise<string[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT DISTINCT titulo_id FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${organizacaoId}::uuid AND id = ANY(${[...ids]}::uuid[])`;
    return LinhasDoDono.parse(linhas).map((linha) => linha.titulo_id);
  }

  /**
   * `FOR NO KEY UPDATE`, por id (lotes cruzados entram em fila, sem impasse), em qualquer status, com os
   * títulos já travados; leia depois, com `ler`.
   */
  async travar(tx: Tx, { organizacaoId, ids }: IdsNaEmpresa): Promise<void> {
    await tx.$queryRaw<unknown[]>`
      SELECT id FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${organizacaoId}::uuid AND id = ANY(${[...ids]}::uuid[])
       ORDER BY id
         FOR NO KEY UPDATE`;
  }

  /** As desta empresa, em qualquer ordem; a que falta não veio. */
  async ler(tx: Tx, { organizacaoId, ids }: IdsNaEmpresa): Promise<SolicitacaoLida[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS_DA_SOLICITACAO}
        FROM ${SOLICITACAO_COM_PARCELA}
       WHERE s.organizacao_id = ${organizacaoId}::uuid AND s.id = ANY(${[...ids]}::uuid[])`;
    return z.array(LinhaDaSolicitacao).parse(linhas).map(solicitacaoDe);
  }
}
