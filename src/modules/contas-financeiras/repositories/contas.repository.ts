import { z } from 'zod';
import {
  TIPOS_DE_CONTA_FINANCEIRA,
  type TipoDeContaFinanceira,
} from '../../../domain/contas-financeiras/tipo-de-conta-financeira.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** Colunas da conta que a empresa edita (fora `ativo`, `versao` e o `saldo_atual`). */
export interface CamposDaConta {
  readonly tipo: TipoDeContaFinanceira;
  readonly nome: string;
  readonly bancoCodigo: string | null;
  readonly agencia: string | null;
  readonly conta: string | null;
  readonly saldoInicial: Dinheiro;
  readonly dataSaldoInicial: DataDeNegocio;
}

/** Uma conta financeira da empresa, como gravada. */
export interface DadosDaConta {
  readonly id: string;
  readonly campos: CamposDaConta;
  readonly saldoAtual: Dinheiro;
  readonly ativo: boolean;
  readonly versao: number;
  readonly criadoEm: Date;
}

export interface ChaveDaConta {
  readonly organizacaoId: string;
  readonly id: string;
}

export interface ChavesDeContas {
  readonly organizacaoId: string;
  readonly ids: readonly string[];
}

export interface ConsultaDeContas {
  readonly organizacaoId: string;
  readonly ativo?: boolean | undefined;
  readonly tipo?: TipoDeContaFinanceira | undefined;
}

export interface NovaConta extends ChaveDaConta {
  readonly campos: CamposDaConta;
}

/** Alteração com trava otimista: só grava se a linha ainda está na versão lida. */
export interface AlteracaoDaConta extends NovaConta {
  readonly versao: number;
}

export interface MudancaDeAtivo extends ChaveDaConta {
  readonly versao: number;
  readonly de: boolean;
  readonly para: boolean;
}

const LinhaDaConta = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DE_CONTA_FINANCEIRA),
  nome: z.string(),
  banco_codigo: z.string().nullable(),
  agencia: z.string().nullable(),
  conta: z.string().nullable(),
  saldo_inicial: z.string(),
  data_saldo_inicial: z.string(),
  saldo_atual: z.string(),
  ativo: z.boolean(),
  versao: z.number().int(),
  criado_em: z.date(),
});

const LinhasDaConta = z.array(LinhaDaConta);

/** Dinheiro e data como texto: nada passa por ponto flutuante nem por fuso do driver. */
const SELECT_CONTA = Prisma.sql`
  SELECT c.id, c.tipo, c.nome::text AS nome, c.banco_codigo, c.agencia, c.conta,
         c.saldo_inicial::text AS saldo_inicial, c.data_saldo_inicial::text AS data_saldo_inicial,
         c.saldo_atual::text AS saldo_atual, c.ativo, c.versao, c.created_at AS criado_em
    FROM contas_financeiras c`;

function deLinha(linha: z.infer<typeof LinhaDaConta>): DadosDaConta {
  return {
    id: linha.id,
    campos: {
      tipo: linha.tipo,
      nome: linha.nome,
      bancoCodigo: linha.banco_codigo,
      agencia: linha.agencia,
      conta: linha.conta,
      saldoInicial: Dinheiro.deTextoComSinal(linha.saldo_inicial),
      dataSaldoInicial: DataDeNegocio.deTexto(linha.data_saldo_inicial),
    },
    saldoAtual: Dinheiro.deTextoComSinal(linha.saldo_atual),
    ativo: linha.ativo,
    versao: linha.versao,
    criadoEm: linha.criado_em,
  };
}

function primeira(linhas: unknown[]): DadosDaConta | null {
  const [linha] = LinhasDaConta.parse(linhas);
  return linha === undefined ? null : deLinha(linha);
}

function filtros(consulta: ConsultaDeContas): Prisma.Sql {
  const ativo = consulta.ativo === undefined ? Prisma.empty : Prisma.sql`AND c.ativo = ${consulta.ativo}`;
  const tipo = consulta.tipo === undefined ? Prisma.empty : Prisma.sql`AND c.tipo = ${consulta.tipo}`;
  return Prisma.sql`${ativo} ${tipo}`;
}

/**
 * Contas financeiras da empresa ativa, sempre em `comTenant`: o RLS mostra e deixa alterar só as da
 * empresa do contexto, e o `organizacaoId` (do `Ator`) vai em toda consulta. Sem DELETE (o GRANT
 * não dá): a conta é desativada. Nome e trio repetidos estouram `23505`
 * (`contas_financeiras_nome_uk`, `contas_financeiras_bancaria_uk`): quem chama traduz.
 */
export class ContasRepository {
  /** Por nome (citext) e id. */
  async listar(tx: Tx, consulta: ConsultaDeContas): Promise<DadosDaConta[]> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_CONTA}
      WHERE c.organizacao_id = ${consulta.organizacaoId}::uuid ${filtros(consulta)}
      ORDER BY c.nome, c.id`;
    return LinhasDaConta.parse(linhas).map(deLinha);
  }

  async obter(tx: Tx, chave: ChaveDaConta): Promise<DadosDaConta | null> {
    return primeira(
      await tx.$queryRaw<unknown[]>`${SELECT_CONTA}
        WHERE c.id = ${chave.id}::uuid AND c.organizacao_id = ${chave.organizacaoId}::uuid`,
    );
  }

  /** `SELECT ... FOR UPDATE` e a leitura: ações sobre a conta e o livro entram em fila. */
  async travar(tx: Tx, chave: ChaveDaConta): Promise<DadosDaConta | null> {
    return primeira(
      await tx.$queryRaw<unknown[]>`${SELECT_CONTA}
        WHERE c.id = ${chave.id}::uuid AND c.organizacao_id = ${chave.organizacaoId}::uuid
        FOR UPDATE`,
    );
  }

  /**
   * Várias contas travadas (`FOR UPDATE`) numa consulta só, em ordem de `id` e sem repetição: duas ações sobre
   * as mesmas contas entram em fila, sem impasse. A ordem global é títulos → parcelas → contas. A que falta
   * (ou é de outra empresa) não vem: quem chama trata.
   */
  async travarVarias(tx: Tx, { organizacaoId, ids }: ChavesDeContas): Promise<DadosDaConta[]> {
    if (ids.length === 0) return [];
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_CONTA}
      WHERE c.organizacao_id = ${organizacaoId}::uuid AND c.id = ANY(${[...ids]}::uuid[])
      ORDER BY c.id
      FOR UPDATE`;
    return LinhasDaConta.parse(linhas).map(deLinha);
  }

  /** O `saldo_atual` nasce igual ao saldo inicial (D48 d). */
  async criar(tx: Tx, nova: NovaConta): Promise<void> {
    const { campos: c } = nova;
    const saldo = c.saldoInicial.paraDecimal();
    await tx.$executeRaw`
      INSERT INTO contas_financeiras (id, organizacao_id, tipo, nome, banco_codigo, agencia, conta,
                                      saldo_inicial, data_saldo_inicial, saldo_atual)
      VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${c.tipo}, ${c.nome}::citext,
              ${c.bancoCodigo}, ${c.agencia}, ${c.conta}, ${saldo}::numeric,
              ${c.dataSaldoInicial.paraTexto()}::date, ${saldo}::numeric)`;
  }

  /**
   * Todos os campos, subindo a `versao`. O `saldo_atual` anda pela diferença do saldo inicial (D48 d), no
   * gatilho `contas_financeiras_saldo`: só o banco o grava.
   * `false` se a versão mudou desde a leitura.
   */
  async atualizar(tx: Tx, alteracao: AlteracaoDaConta): Promise<boolean> {
    const { campos: c } = alteracao;
    const saldo = c.saldoInicial.paraDecimal();
    const alteradas = await tx.$executeRaw`
      UPDATE contas_financeiras
         SET tipo = ${c.tipo}, nome = ${c.nome}::citext, banco_codigo = ${c.bancoCodigo},
             agencia = ${c.agencia}, conta = ${c.conta}, saldo_inicial = ${saldo}::numeric,
             data_saldo_inicial = ${c.dataSaldoInicial.paraTexto()}::date,
             versao = versao + 1, updated_at = now()
       WHERE id = ${alteracao.id}::uuid AND organizacao_id = ${alteracao.organizacaoId}::uuid
         AND versao = ${alteracao.versao}`;
    return alteradas === 1;
  }

  /** `UPDATE ... WHERE ativo = :de AND versao = :lida`; `false` se a linha mudou. */
  async mudarAtivo(tx: Tx, mudanca: MudancaDeAtivo): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE contas_financeiras SET ativo = ${mudanca.para}, versao = versao + 1, updated_at = now()
       WHERE id = ${mudanca.id}::uuid AND organizacao_id = ${mudanca.organizacaoId}::uuid
         AND ativo = ${mudanca.de} AND versao = ${mudanca.versao}`;
    return alteradas === 1;
  }
}
