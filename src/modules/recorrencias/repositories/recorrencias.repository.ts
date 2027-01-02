import { z } from 'zod';
import {
  type CompetenciaDaRecorrencia,
  MESES_DA_COMPETENCIA,
} from '../../../domain/recorrencias/competencia-da-recorrencia.js';
import type { CamposEditaveis } from '../../../domain/recorrencias/campos-da-edicao.js';
import {
  BLOQUEIO_POR_ATRASO,
  BLOQUEIO_POR_DUPLICIDADE,
} from '../../../domain/recorrencias/decisao-da-proxima-data.js';
import type { EncargosDaRecorrencia } from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import type { CamposDaRecorrencia } from '../../../domain/recorrencias/gerador-de-datas.js';
import { MAXIMO_DE_ANTECEDENCIA } from '../../../domain/recorrencias/recorrencia-nova.js';
import {
  STATUS_DA_RECORRENCIA,
  type StatusDaRecorrencia,
} from '../../../domain/recorrencias/recorrencia.maquina.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { FiltrosDasRecorrencias } from '../validators/listar-recorrencias.validator.js';
import {
  COLUNAS_DA_RECORRENCIA,
  LinhaDaRecorrencia,
  modeloDe,
  type ModeloDaRecorrencia,
} from './linha-da-recorrencia.js';

export interface ChaveDaRecorrencia {
  readonly organizacaoId: string;
  readonly id: string;
}

/** Nasce ativa, sem título gerado e com a próxima data no início. */
export interface NovaRecorrencia extends ChaveDaRecorrencia, CamposDaRecorrencia {
  readonly tipo: TipoDoTitulo;
  readonly pessoaId: string;
  readonly descricao: string;
  readonly contaPrevistaId: string | null;
  readonly competencia: CompetenciaDaRecorrencia;
  readonly encargos: EncargosDaRecorrencia;
  readonly antecedenciaDias: number;
  readonly criadoPor: string;
}

export interface ConsultaDasRecorrencias {
  readonly organizacaoId: string;
  readonly filtros: FiltrosDasRecorrencias;
  /** Id da última da página anterior (ordem decrescente de id). */
  readonly aposId: string | null;
  /** Lê uma a mais para saber se há próxima página. */
  readonly quantas: number;
}

export interface RecorrenciaTravada {
  readonly versao: number;
  readonly status: StatusDaRecorrencia;
}

const LinhasTravadas = z.array(z.object({ versao: z.number().int(), status: z.enum(STATUS_DA_RECORRENCIA) }));

/** O que toda escrita na recorrência leva. */
interface Escrita {
  readonly chave: ChaveDaRecorrencia;
  readonly versaoLida: number;
}

export interface AlteracaoDaRecorrencia extends Escrita {
  readonly campos: Omit<CamposEditaveis, 'rateio'>;
  readonly proximaData: DataDeNegocio;
  /** Quem fez a edição sensível; nulo = não sensível, e a confirmação de duplicidade fica. */
  readonly editorSensivel: string | null;
  readonly limpaBloqueio: boolean;
}

export interface MudancaDeValor extends Escrita {
  readonly editorSensivel: string;
}

export interface AvancoDaProximaData extends Escrita {
  readonly proximaData: DataDeNegocio;
}

/** Depois de gerar o título da próxima data. */
export interface AvancoDaGeracao extends AvancoDaProximaData {
  /** Já com o título que acabou de sair. */
  readonly geradas: number;
}

/** D121 (b): as datas até aqui saem, mesmo com atraso longo. */
export interface LiberacaoDoAtraso extends Escrita {
  readonly ate: DataDeNegocio;
}

export interface BloqueioDaProximaData extends Escrita {
  readonly codigo: string;
}

/** O que só o título gerado leva: de quem é, quem não o aprova (RN-08) e a confirmação da RN-07b. */
export interface AutoriaDaRecorrencia {
  readonly criadoPor: string;
  readonly editoresSensiveis: readonly string[];
  readonly confirmacao: { readonly confirmadaPor: string; readonly justificativa: string } | null;
}

/** Onde a página anterior da lista a gerar parou. */
export interface PosicaoAGerar extends ChaveDaRecorrencia {
  readonly proximaData: string;
}

export interface ConsultaAGerar {
  /** O dia de hoje no fuso mais adiantado. */
  readonly ate: DataDeNegocio;
  readonly apos: PosicaoAGerar | null;
  readonly quantas: number;
}

const LinhasDaAutoria = z.array(
  z.object({
    criado_por: z.uuid(),
    editores_sensiveis: z.array(z.uuid()),
    duplicidade_confirmada_por: z.uuid().nullable(),
    duplicidade_justificativa: z.string().nullable(),
  }),
);

const LinhasAGerar = z.array(z.object({ id: z.uuid(), organizacaoId: z.uuid(), proximaData: z.string() }));

export interface ConfirmacaoDeDuplicidade extends Escrita {
  readonly confirmadaPor: string;
  readonly justificativa: string;
  /** A data confirmada, se está atrasada: libera também o atraso dela (D121 e). */
  readonly liberaAtrasoAte: DataDeNegocio | null;
}

/** Quem criou já é impedido e não entra; quem já está não repete (D116 d). */
const editoresApos = (editor: string | null): Prisma.Sql => Prisma.sql`
  CASE WHEN ${editor}::uuid IS NULL OR criado_por = ${editor}::uuid
         OR ${editor}::uuid = ANY(editores_sensiveis) THEN editores_sensiveis
       ELSE array_append(editores_sensiveis, ${editor}::uuid) END`;

const naVersao = ({ chave, versaoLida }: Escrita): Prisma.Sql => Prisma.sql`
  organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid AND versao = ${versaoLida}`;

const NADA = Prisma.empty;

function filtrosDe({ filtros: f, aposId }: ConsultaDasRecorrencias): Prisma.Sql {
  const status = f.status === undefined ? NADA : Prisma.sql`AND r.status = ${f.status}`;
  const tipo = f.tipo === undefined ? NADA : Prisma.sql`AND r.tipo_titulo = ${f.tipo}`;
  const pessoa = f.pessoaId === undefined ? NADA : Prisma.sql`AND r.pessoa_id = ${f.pessoaId}::uuid`;
  const apos = aposId === null ? NADA : Prisma.sql`AND r.id < ${aposId}::uuid`;
  return Prisma.sql`${status} ${tipo} ${pessoa} ${apos}`;
}

/** As recorrências da empresa ativa (`comTenant`) e as do worker (`comSistema`); rateio e valores têm repositório próprio. */
export class RecorrenciasRepository {
  async inserir(tx: Tx, nova: NovaRecorrencia): Promise<void> {
    const { encargos: e, inicio } = nova;
    await tx.$executeRaw`
      INSERT INTO recorrencias (id, organizacao_id, tipo_titulo, pessoa_id, descricao, conta_prevista_id,
                                competencia_meses, multa_pct, juros_mes_pct, desconto_valor, desconto_dias,
                                frequencia, intervalo, unidade_intervalo, dia_referencia, inicio, fim,
                                ocorrencias_max, antecedencia_dias, proxima_data, criado_por)
      VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${nova.tipo}, ${nova.pessoaId}::uuid,
              ${nova.descricao}, ${nova.contaPrevistaId}::uuid, ${MESES_DA_COMPETENCIA[nova.competencia]},
              ${e.multa.paraDecimal()}::numeric, ${e.jurosAoMes.paraDecimal()}::numeric,
              ${e.desconto.paraDecimal()}::numeric, ${e.descontoDias}, ${nova.frequencia},
              ${nova.intervalo?.quantidade ?? null}, ${nova.intervalo?.unidade ?? null},
              ${nova.diaDeReferencia}, ${inicio.paraTexto()}::date, ${nova.fim?.paraTexto() ?? null}::date,
              ${nova.ocorrenciasMax}, ${nova.antecedenciaDias}, ${inicio.paraTexto()}::date,
              ${nova.criadoPor}::uuid)`;
  }

  /** Antes de tudo, na ordem global das travas; `null` se não é desta empresa. */
  async travar(tx: Tx, { organizacaoId, id }: ChaveDaRecorrencia): Promise<RecorrenciaTravada | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT versao, status FROM recorrencias
       WHERE organizacao_id = ${organizacaoId}::uuid AND id = ${id}::uuid
         FOR NO KEY UPDATE`;
    return LinhasTravadas.parse(linhas)[0] ?? null;
  }

  /**
   * Grava a edição e sobe a `versao`; `false` se ela mudou desde a leitura. O editor entra no mesmo comando,
   * antes do rateio e dos valores: o banco os recusa de quem não está na lista.
   */
  async atualizar(tx: Tx, alteracao: AlteracaoDaRecorrencia): Promise<boolean> {
    const { campos: c, proximaData, editorSensivel: editor } = alteracao;
    const { encargos: e } = c;
    const alteradas = await tx.$executeRaw`
      UPDATE recorrencias
         SET pessoa_id = ${c.pessoaId}::uuid, descricao = ${c.descricao},
             conta_prevista_id = ${c.contaPrevistaId}::uuid,
             competencia_meses = ${MESES_DA_COMPETENCIA[c.competencia]},
             multa_pct = ${e.multa.paraDecimal()}::numeric,
             juros_mes_pct = ${e.jurosAoMes.paraDecimal()}::numeric,
             desconto_valor = ${e.desconto.paraDecimal()}::numeric, desconto_dias = ${e.descontoDias},
             frequencia = ${c.frequencia}, intervalo = ${c.intervalo?.quantidade ?? null},
             unidade_intervalo = ${c.intervalo?.unidade ?? null}, dia_referencia = ${c.diaDeReferencia},
             inicio = ${c.inicio.paraTexto()}::date, fim = ${c.fim?.paraTexto() ?? null}::date,
             ocorrencias_max = ${c.ocorrenciasMax}, antecedencia_dias = ${c.antecedenciaDias},
             proxima_data = ${proximaData.paraTexto()}::date,
             bloqueio_codigo = CASE WHEN ${alteracao.limpaBloqueio} THEN NULL ELSE bloqueio_codigo END,
             duplicidade_confirmada_por =
               CASE WHEN ${editor}::uuid IS NULL THEN duplicidade_confirmada_por END,
             duplicidade_justificativa =
               CASE WHEN ${editor}::uuid IS NULL THEN duplicidade_justificativa END,
             editores_sensiveis = ${editoresApos(editor)}, versao = versao + 1
       WHERE ${naVersao(alteracao)}`;
    return alteradas === 1;
  }

  /** A parte da recorrência na mudança de valor, sempre sensível: antes de gravar o valor. */
  async registrarMudancaDeValor(tx: Tx, mudanca: MudancaDeValor): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE recorrencias
         SET bloqueio_codigo = NULL, duplicidade_confirmada_por = NULL, duplicidade_justificativa = NULL,
             editores_sensiveis = ${editoresApos(mudanca.editorSensivel)}, versao = versao + 1
       WHERE ${naVersao(mudanca)}`;
    return alteradas === 1;
  }

  /** A data pulada leva junto o bloqueio e a confirmação, que eram dela. */
  async avancarProximaData(tx: Tx, avanco: AvancoDaProximaData): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE recorrencias
         SET proxima_data = ${avanco.proximaData.paraTexto()}::date, bloqueio_codigo = NULL,
             duplicidade_confirmada_por = NULL, duplicidade_justificativa = NULL, versao = versao + 1
       WHERE ${naVersao(avanco)}`;
    return alteradas === 1;
  }

  /** Um título a mais: a próxima data muda, e o que era da anterior sai (D120 d). Roda em `comSistema`. */
  async avancarAposGerar(tx: Tx, avanco: AvancoDaGeracao): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE recorrencias
         SET ocorrencias_geradas = ${avanco.geradas}, proxima_data = ${avanco.proximaData.paraTexto()}::date,
             bloqueio_codigo = NULL, duplicidade_confirmada_por = NULL, duplicidade_justificativa = NULL,
             versao = versao + 1
       WHERE ${naVersao(avanco)}`;
    return alteradas === 1;
  }

  /** A próxima data não saiu. A confirmação de duplicidade sai junto. Roda em `comSistema`. */
  async bloquear(tx: Tx, bloqueio: BloqueioDaProximaData): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE recorrencias
         SET bloqueio_codigo = ${bloqueio.codigo}, duplicidade_confirmada_por = NULL,
             duplicidade_justificativa = NULL, versao = versao + 1
       WHERE ${naVersao(bloqueio)}`;
    return alteradas === 1;
  }

  /** Com a recorrência travada; `null` se não é desta empresa. */
  async autoria(tx: Tx, { organizacaoId, id }: ChaveDaRecorrencia): Promise<AutoriaDaRecorrencia | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT criado_por, editores_sensiveis, duplicidade_confirmada_por, duplicidade_justificativa
        FROM recorrencias
       WHERE organizacao_id = ${organizacaoId}::uuid AND id = ${id}::uuid`;
    const [linha] = LinhasDaAutoria.parse(linhas);
    if (linha === undefined) return null;
    const { duplicidade_confirmada_por: confirmadaPor, duplicidade_justificativa: justificativa } = linha;
    return {
      criadoPor: linha.criado_por,
      editoresSensiveis: linha.editores_sensiveis,
      // O banco guarda os dois, ou nenhum.
      confirmacao: confirmadaPor === null || justificativa === null ? null : { confirmadaPor, justificativa },
    };
  }

  /**
   * As que podem estar no prazo, de todas as empresas, só com ids: a única consulta daqui sem empresa, para o job
   * em `comSistema`. Quem confere o prazo no fuso da empresa é a geração. Segue `recorrencias_a_gerar_ix`.
   */
  async aGerar(tx: Tx, { ate, apos, quantas }: ConsultaAGerar): Promise<PosicaoAGerar[]> {
    const teto = ate.somarDias(MAXIMO_DE_ANTECEDENCIA).paraTexto();
    const seguintes =
      apos === null
        ? NADA
        : Prisma.sql`AND (proxima_data, id) > (${apos.proximaData}::date, ${apos.id}::uuid)`;
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, organizacao_id AS "organizacaoId", proxima_data::text AS "proximaData"
        FROM recorrencias
       WHERE status = 'ativa' AND proxima_data <= ${teto}::date
         AND proxima_data - antecedencia_dias <= ${ate.paraTexto()}::date
         AND bloqueio_codigo IS DISTINCT FROM ${BLOQUEIO_POR_DUPLICIDADE}
         AND bloqueio_codigo IS DISTINCT FROM ${BLOQUEIO_POR_ATRASO} ${seguintes}
       ORDER BY proxima_data, id
       LIMIT ${quantas}`;
    return LinhasAGerar.parse(linhas);
  }

  /** Solta as datas vencidas até `ate` para o job gerar (D121 b). O banco confere que é a pessoa da sessão. */
  async liberarAtraso(tx: Tx, liberacao: LiberacaoDoAtraso): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE recorrencias
         SET atraso_liberado_ate = ${liberacao.ate.paraTexto()}::date, bloqueio_codigo = NULL,
             versao = versao + 1
       WHERE ${naVersao(liberacao)}`;
    return alteradas === 1;
  }

  /** Solta a próxima data para o job gerar (D116 g). O GREATEST ignora o nulo: a liberação só avança. */
  async confirmarDuplicidade(tx: Tx, confirmacao: ConfirmacaoDeDuplicidade): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE recorrencias
         SET bloqueio_codigo = NULL, duplicidade_confirmada_por = ${confirmacao.confirmadaPor}::uuid,
             duplicidade_justificativa = ${confirmacao.justificativa},
             atraso_liberado_ate =
               GREATEST(atraso_liberado_ate, ${confirmacao.liberaAtrasoAte?.paraTexto() ?? null}::date),
             versao = versao + 1
       WHERE ${naVersao(confirmacao)}`;
    return alteradas === 1;
  }

  /** `null` se não é desta empresa. */
  async obter(tx: Tx, { organizacaoId, id }: ChaveDaRecorrencia): Promise<ModeloDaRecorrencia | null> {
    const filtro = Prisma.sql`r.organizacao_id = ${organizacaoId}::uuid AND r.id = ${id}::uuid`;
    return (await this.ler(tx, filtro))[0] ?? null;
  }

  /** Da mais nova à mais antiga (id UUIDv7). */
  async listar(tx: Tx, consulta: ConsultaDasRecorrencias): Promise<ModeloDaRecorrencia[]> {
    return this.ler(
      tx,
      Prisma.sql`r.organizacao_id = ${consulta.organizacaoId}::uuid ${filtrosDe(consulta)}
                 ORDER BY r.id DESC LIMIT ${consulta.quantas}`,
    );
  }

  /** O `IS TRUE` tira a empresa do índice das pessoas: em empresa nova, o banco releria todas a cada linha. */
  private async ler(tx: Tx, aPartirDoWhere: Prisma.Sql): Promise<ModeloDaRecorrencia[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS_DA_RECORRENCIA}
        FROM recorrencias r
        JOIN pessoas p ON p.id = r.pessoa_id AND (p.organizacao_id = r.organizacao_id) IS TRUE
       WHERE ${aPartirDoWhere}`;
    return z.array(LinhaDaRecorrencia).parse(linhas).map(modeloDe);
  }
}
