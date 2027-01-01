import { z } from 'zod';
import { SITUACOES_DA_CONTA, type SituacaoDaConta } from '../../../domain/extratos/conta-do-arquivo.js';
import {
  STATUS_DA_IMPORTACAO,
  type StatusDaImportacao,
} from '../../../domain/extratos/importacao.maquina.js';
import { AVISOS_DO_ARQUIVO, type AvisoDoArquivo } from '../../../domain/extratos/leitor-de-extrato.js';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import type { ContasDoArquivo } from '../../../domain/extratos/limites-da-gravacao.js';
import type { SaldoInformado } from '../../../domain/extratos/saldo-informado.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { ConfigDoMapeamentoSchema } from '../validators/config-do-mapeamento.js';

export const FORMATOS_DO_EXTRATO = ['ofx', 'csv'] as const;
export type FormatoDoExtrato = (typeof FORMATOS_DO_EXTRATO)[number];

export interface ChaveDaImportacao {
  readonly organizacaoId: string;
  readonly id: string;
}

export interface NovaImportacao extends ChaveDaImportacao {
  readonly contaId: string;
  readonly arquivoId: string;
  readonly formato: FormatoDoExtrato;
  /** Só no CSV: a cópia que vale para esta importação, mesmo que o modelo mude depois. */
  readonly mapeamento: MapeamentoCsv | null;
  readonly criadaPor: string;
}

/** O que o job precisa para ler o arquivo. */
export interface ImportacaoALer {
  readonly contaId: string;
  readonly arquivoId: string;
  readonly formato: FormatoDoExtrato;
  /** Nulo no OFX, ou se o gravado não é um mapeamento válido. */
  readonly mapeamento: MapeamentoCsv | null;
  readonly status: StatusDaImportacao;
}

export interface ImportacaoAberta {
  readonly id: string;
  readonly vencida: boolean;
}

/** Os quatro somam as linhas da prévia. */
export interface ContadoresDaImportacao {
  readonly novas: number;
  readonly jaImportadas: number;
  readonly possiveisDuplicadas: number;
  readonly ignoradas: number;
}

export interface ErroDaFalha {
  readonly linha: number;
  readonly posicao: number;
  readonly codigo: string;
  readonly campo?: string | undefined;
}

/** Uma importação da empresa, como gravada, com o que o relógio e as outras da conta dizem agora. */
export interface DadosDaImportacao {
  readonly id: string;
  readonly contaId: string;
  readonly arquivoId: string;
  readonly formato: FormatoDoExtrato;
  readonly mapeamento: MapeamentoCsv | null;
  readonly status: StatusDaImportacao;
  readonly falha: { readonly codigo: string; readonly erros: readonly ErroDaFalha[] } | null;
  readonly contaSituacao: SituacaoDaConta | null;
  readonly contasDoArquivo: ContasDoArquivo | null;
  readonly saldoInformado: SaldoInformado | null;
  readonly avisos: readonly AvisoDoArquivo[];
  readonly contadores: ContadoresDaImportacao;
  readonly pendentes: number;
  readonly expiraEm: Date;
  readonly vencida: boolean;
  readonly temOutraAberta: boolean;
  /** Alguma linha dela está numa conciliação ativa. */
  readonly temLinhaConciliada: boolean;
  readonly criadaPor: string;
  readonly criadaEm: Date;
  readonly versao: number;
}

const Conta = z.object({
  banco: z.string().nullable(),
  agencia: z.string().nullable(),
  numero: z.string(),
  tipo: z.string().nullable(),
});

const LinhaALer = z.object({
  conta_id: z.uuid(),
  arquivo_id: z.uuid(),
  formato: z.enum(FORMATOS_DO_EXTRATO),
  // Inválido vira nulo em vez de erro: a importação segue visível e pode ser descartada.
  mapeamento: ConfigDoMapeamentoSchema.nullable().catch(null),
  status: z.enum(STATUS_DA_IMPORTACAO),
});

const LinhaDaImportacao = LinhaALer.extend({
  id: z.uuid(),
  falha_codigo: z.string().nullable(),
  falha_erros: z
    .array(
      z.object({
        linha: z.number().int(),
        posicao: z.number().int(),
        codigo: z.string(),
        campo: z.string().optional(),
      }),
    )
    .nullable(),
  conta_situacao: z.enum(SITUACOES_DA_CONTA).nullable(),
  contas_do_arquivo: z.object({ lida: Conta.nullable(), outras: z.array(Conta) }).nullable(),
  saldo_informado: z.string().nullable(),
  data_saldo_informado: z.string().nullable(),
  avisos: z.array(z.enum(AVISOS_DO_ARQUIVO)),
  novas: z.number().int(),
  ja_importadas: z.number().int(),
  possiveis_duplicadas: z.number().int(),
  ignoradas: z.number().int(),
  pendentes: z.number().int(),
  expira_em: z.date(),
  vencida: z.boolean(),
  tem_outra_aberta: z.boolean(),
  criada_por: z.uuid(),
  criada_em: z.date(),
  versao: z.number().int(),
});

const LinhasAbertas = z.array(z.object({ id: z.uuid(), vencida: z.boolean() }));

/** Trava de aplicação das criações da empresa (`travarCriacao`). */
const TRAVA_DA_CRIACAO = 'importacoes_extrato';
const LinhasDosPedidos = z.array(z.object({ pedida_em: z.date() }));

const IdsDasLinhas = z.tuple([z.object({ ids: z.array(z.string()) })]);

type Linha = z.infer<typeof LinhaDaImportacao>;

function saldoDe({ saldo_informado: valor, data_saldo_informado: data }: Linha): SaldoInformado | null {
  if (valor === null || data === null) return null;
  return { valor: Dinheiro.deTextoComSinal(valor), data: DataDeNegocio.deTexto(data) };
}

function importacaoDe(linha: Linha, temLinhaConciliada: boolean): DadosDaImportacao {
  const { falha_codigo: codigo } = linha;
  return {
    id: linha.id,
    contaId: linha.conta_id,
    arquivoId: linha.arquivo_id,
    formato: linha.formato,
    mapeamento: linha.mapeamento,
    status: linha.status,
    falha: codigo === null ? null : { codigo, erros: linha.falha_erros ?? [] },
    contaSituacao: linha.conta_situacao,
    contasDoArquivo: linha.contas_do_arquivo,
    saldoInformado: saldoDe(linha),
    avisos: linha.avisos,
    contadores: {
      novas: linha.novas,
      jaImportadas: linha.ja_importadas,
      possiveisDuplicadas: linha.possiveis_duplicadas,
      ignoradas: linha.ignoradas,
    },
    pendentes: linha.pendentes,
    expiraEm: linha.expira_em,
    vencida: linha.vencida,
    temOutraAberta: linha.tem_outra_aberta,
    temLinhaConciliada,
    criadaPor: linha.criada_por,
    criadaEm: linha.criada_em,
    versao: linha.versao,
  };
}

/**
 * `importacoes_extrato` (S7.3b), sempre em `comTenant`, com a empresa em toda consulta. O status só muda pelo
 * `ExecutorDeTransicao`. O vencimento é o do relógio do banco (`expira_em <= now()`), igual ao do gatilho.
 */
export class ImportacoesRepository {
  /** Nasce `processando`. Outra aberta na conta estoura `23505` (`importacoes_extrato_aberta_uk`). */
  async criar(tx: Tx, nova: NovaImportacao): Promise<void> {
    const mapeamento = nova.mapeamento === null ? null : JSON.stringify(nova.mapeamento);
    await tx.$executeRaw`
      INSERT INTO importacoes_extrato (id, organizacao_id, conta_id, arquivo_id, formato, mapeamento,
                                       criada_por)
      VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${nova.contaId}::uuid, ${nova.arquivoId}::uuid,
              ${nova.formato}, ${mapeamento}::jsonb, ${nova.criadaPor}::uuid)`;
  }

  /** A `processando` ou `pronta` da conta: no máximo uma. Chame com a conta travada. */
  async abertaDaConta(tx: Tx, organizacaoId: string, contaId: string): Promise<ImportacaoAberta | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, expira_em <= now() AS vencida FROM importacoes_extrato
       WHERE organizacao_id = ${organizacaoId}::uuid AND conta_id = ${contaId}::uuid
         AND status IN ('processando', 'pronta')`;
    return LinhasAbertas.parse(linhas)[0] ?? null;
  }

  /** Põe em fila, até o fim da transação, as criações da empresa: a contagem do dia não corre. */
  async travarCriacao(tx: Tx, organizacaoId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DA_CRIACAO}), hashtext(${organizacaoId}::uuid::text))`;
  }

  /**
   * Quando foram pedidas as das últimas 48 horas, em qualquer conta e status. Quem chama separa as do dia: há
   * fuso que o cadastro aceita e o banco não conhece (`Europe/Kiev`).
   */
  async pedidosRecentes(tx: Tx, organizacaoId: string): Promise<Date[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT created_at AS pedida_em FROM importacoes_extrato
       WHERE organizacao_id = ${organizacaoId}::uuid AND created_at > now() - interval '48 hours'`;
    return LinhasDosPedidos.parse(linhas).map((linha) => linha.pedida_em);
  }

  async obterParaLer(tx: Tx, chave: ChaveDaImportacao): Promise<ImportacaoALer | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT conta_id, arquivo_id, formato, mapeamento, status FROM importacoes_extrato
       WHERE id = ${chave.id}::uuid AND organizacao_id = ${chave.organizacaoId}::uuid`;
    const [linha] = z.array(LinhaALer).parse(linhas);
    if (linha === undefined) return null;
    const { conta_id: contaId, arquivo_id: arquivoId, ...resto } = linha;
    return { contaId, arquivoId, ...resto };
  }

  async obter(tx: Tx, chave: ChaveDaImportacao): Promise<DadosDaImportacao | null> {
    return this.ler(tx, chave, Prisma.empty);
  }

  /** `obter` com `FOR UPDATE`. A conta é travada antes: conta → importação. */
  async travar(tx: Tx, chave: ChaveDaImportacao): Promise<DadosDaImportacao | null> {
    return this.ler(tx, chave, Prisma.sql`FOR UPDATE OF i`);
  }

  private async ler(tx: Tx, chave: ChaveDaImportacao, trava: Prisma.Sql): Promise<DadosDaImportacao | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT i.id, i.conta_id, i.arquivo_id, i.formato, i.mapeamento, i.status, i.falha_codigo,
             i.falha_erros, i.conta_situacao, i.contas_do_arquivo, i.saldo_informado::text AS saldo_informado,
             i.data_saldo_informado::text AS data_saldo_informado, i.avisos, i.novas, i.ja_importadas,
             i.possiveis_duplicadas, i.ignoradas, i.pendentes, i.expira_em, i.expira_em <= now() AS vencida,
             EXISTS (SELECT 1 FROM importacoes_extrato o
                      WHERE o.organizacao_id = i.organizacao_id AND o.conta_id = i.conta_id AND o.id <> i.id
                        AND o.status IN ('processando', 'pronta')) AS tem_outra_aberta,
             i.criada_por, i.created_at AS criada_em, i.versao
        FROM importacoes_extrato i
       WHERE i.id = ${chave.id}::uuid AND i.organizacao_id = ${chave.organizacaoId}::uuid
       ${trava}`;
    const [linha] = z.array(LinhaDaImportacao).parse(linhas);
    if (linha === undefined) return null;
    // Só a confirmada tem linha no extrato.
    return importacaoDe(linha, linha.status === 'confirmada' && (await this.temLinhaConciliada(tx, chave)));
  }

  /**
   * Em dois comandos, com os ids indo e voltando: num só, com a estatística de antes de a empresa conciliar
   * muito, o banco relê todos os itens dela a cada linha da importação.
   */
  private async temLinhaConciliada(tx: Tx, { id, organizacaoId }: ChaveDaImportacao): Promise<boolean> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT COALESCE(array_agg(e.id::text), '{}') AS ids FROM extrato_linhas e
       WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.importacao_id = ${id}::uuid`;
    const [{ ids }] = IdsDasLinhas.parse(linhas);
    const achadas = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM conciliacao_itens c
       WHERE c.organizacao_id = ${organizacaoId}::uuid AND c.extrato_linha_id = ANY(${ids}::uuid[]) AND c.ativo
       LIMIT 1`;
    return achadas.length > 0;
  }
}
