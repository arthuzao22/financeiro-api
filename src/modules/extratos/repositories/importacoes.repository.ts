import { z } from 'zod';
import { SITUACOES_DA_CONTA, type SituacaoDaConta } from '../../../domain/extratos/conta-do-arquivo.js';
import {
  STATUS_DA_IMPORTACAO,
  type StatusDaImportacao,
} from '../../../domain/extratos/importacao.maquina.js';
import { AVISOS_DO_ARQUIVO, type AvisoDoArquivo } from '../../../domain/extratos/leitor-de-extrato.js';
import type { ContasDoArquivo } from '../../../domain/extratos/limites-da-gravacao.js';
import type { SaldoInformado } from '../../../domain/extratos/saldo-informado.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** O CSV entra na S7.5. */
export const FORMATOS_DO_EXTRATO = ['ofx'] as const;
export type FormatoDoExtrato = (typeof FORMATOS_DO_EXTRATO)[number];

export interface ChaveDaImportacao {
  readonly organizacaoId: string;
  readonly id: string;
}

export interface NovaImportacao extends ChaveDaImportacao {
  readonly contaId: string;
  readonly arquivoId: string;
  readonly formato: FormatoDoExtrato;
  readonly criadaPor: string;
}

/** O que o job precisa para ler o arquivo. */
export interface ImportacaoALer {
  readonly contaId: string;
  readonly arquivoId: string;
  readonly formato: FormatoDoExtrato;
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

type Linha = z.infer<typeof LinhaDaImportacao>;

function saldoDe({ saldo_informado: valor, data_saldo_informado: data }: Linha): SaldoInformado | null {
  if (valor === null || data === null) return null;
  return { valor: Dinheiro.deTextoComSinal(valor), data: DataDeNegocio.deTexto(data) };
}

function importacaoDe(linha: Linha): DadosDaImportacao {
  const { falha_codigo: codigo } = linha;
  return {
    id: linha.id,
    contaId: linha.conta_id,
    arquivoId: linha.arquivo_id,
    formato: linha.formato,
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
    await tx.$executeRaw`
      INSERT INTO importacoes_extrato (id, organizacao_id, conta_id, arquivo_id, formato, criada_por)
      VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${nova.contaId}::uuid, ${nova.arquivoId}::uuid,
              ${nova.formato}, ${nova.criadaPor}::uuid)`;
  }

  /** A `processando` ou `pronta` da conta: no máximo uma. Chame com a conta travada. */
  async abertaDaConta(tx: Tx, organizacaoId: string, contaId: string): Promise<ImportacaoAberta | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, expira_em <= now() AS vencida FROM importacoes_extrato
       WHERE organizacao_id = ${organizacaoId}::uuid AND conta_id = ${contaId}::uuid
         AND status IN ('processando', 'pronta')`;
    return LinhasAbertas.parse(linhas)[0] ?? null;
  }

  async obterParaLer(tx: Tx, chave: ChaveDaImportacao): Promise<ImportacaoALer | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT conta_id, arquivo_id, formato, status FROM importacoes_extrato
       WHERE id = ${chave.id}::uuid AND organizacao_id = ${chave.organizacaoId}::uuid`;
    const [linha] = z.array(LinhaALer).parse(linhas);
    if (linha === undefined) return null;
    const { conta_id: contaId, arquivo_id: arquivoId, formato, status } = linha;
    return { contaId, arquivoId, formato, status };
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
      SELECT i.id, i.conta_id, i.arquivo_id, i.formato, i.status, i.falha_codigo, i.falha_erros,
             i.conta_situacao, i.contas_do_arquivo, i.saldo_informado::text AS saldo_informado,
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
    return linha === undefined ? null : importacaoDe(linha);
  }
}
