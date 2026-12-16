import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { PosicaoNaLista } from '../../../shared/http/cursor.js';
import { TIPOS_DE_PESSOA, type TipoPessoa } from '../validators/campos-da-pessoa.js';
import type { PapelDaPessoa } from '../validators/listar-pessoas.validator.js';

/** Colunas de cadastro de `pessoas` que a empresa edita (fora o cifrado, o `ativo` e a `versao`). */
export interface CamposDaPessoa {
  readonly tipoPessoa: TipoPessoa;
  /** Normalizado pela classe `Documento` (sem máscara, em maiúsculas). */
  readonly documento: string | null;
  readonly nome: string;
  readonly nomeFantasia: string | null;
  readonly ehCliente: boolean;
  readonly ehFornecedor: boolean;
  readonly email: string | null;
  readonly telefone: string | null;
  readonly cep: string | null;
  readonly logradouro: string | null;
  readonly numero: string | null;
  readonly complemento: string | null;
  readonly bairro: string | null;
  readonly cidade: string | null;
  readonly uf: string | null;
  readonly observacoes: string | null;
}

/** Os campos na ordem do cadastro: a comparação do PATCH e a auditoria seguem esta lista. */
export const CAMPOS_DA_PESSOA: readonly (keyof CamposDaPessoa)[] = [
  'tipoPessoa',
  'documento',
  'nome',
  'nomeFantasia',
  'ehCliente',
  'ehFornecedor',
  'email',
  'telefone',
  'cep',
  'logradouro',
  'numero',
  'complemento',
  'bairro',
  'cidade',
  'uf',
  'observacoes',
];

/** Uma pessoa da empresa, como gravada. */
export interface DadosDaPessoa {
  readonly id: string;
  readonly campos: CamposDaPessoa;
  /** `v1:iv:tag:dado` do `CifradorAesGcm`; só o `CofreDeDadosBancarios` abre. */
  readonly dadosBancariosCifrados: string | null;
  readonly ativo: boolean;
  readonly versao: number;
  readonly criadoEm: Date;
}

export interface ChaveDaPessoa {
  readonly organizacaoId: string;
  readonly id: string;
}

export interface ConsultaDePessoas {
  readonly organizacaoId: string;
  /** Lê um a mais para saber se há próxima página. */
  readonly quantos: number;
  readonly apos: PosicaoNaLista | null;
  readonly busca?: string | undefined;
  readonly papel?: PapelDaPessoa | undefined;
  readonly ativo?: boolean | undefined;
}

/** O que se grava na criação e na alteração. */
export interface GravacaoDaPessoa {
  readonly campos: CamposDaPessoa;
  readonly dadosBancariosCifrados: string | null;
}

export interface NovaPessoa extends ChaveDaPessoa, GravacaoDaPessoa {}

/** Alteração com trava otimista: só grava se a linha ainda está na versão lida. */
export interface AlteracaoDaPessoa extends ChaveDaPessoa, GravacaoDaPessoa {
  readonly versao: number;
}

export interface MudancaDeAtivo extends ChaveDaPessoa {
  readonly versao: number;
  readonly de: boolean;
  readonly para: boolean;
}

const LinhaDaPessoa = z.object({
  id: z.uuid(),
  tipo_pessoa: z.enum(TIPOS_DE_PESSOA),
  documento: z.string().nullable(),
  nome: z.string(),
  nome_fantasia: z.string().nullable(),
  eh_cliente: z.boolean(),
  eh_fornecedor: z.boolean(),
  email: z.string().nullable(),
  telefone: z.string().nullable(),
  cep: z.string().nullable(),
  logradouro: z.string().nullable(),
  numero: z.string().nullable(),
  complemento: z.string().nullable(),
  bairro: z.string().nullable(),
  cidade: z.string().nullable(),
  uf: z.string().nullable(),
  observacoes: z.string().nullable(),
  dados_bancarios_cifrados: z.string().nullable(),
  ativo: z.boolean(),
  versao: z.number().int(),
  criado_em: z.date(),
});

const LinhasDaPessoa = z.array(LinhaDaPessoa);

/**
 * O cursor guarda milissegundos (`Cursor`); `created_at` tem microssegundos. A ordem e a
 * comparação usam o mesmo corte, para não pular nem repetir linha entre páginas.
 */
const CRIADO_EM_MS = Prisma.sql`date_trunc('milliseconds', p.created_at)`;

const SELECT_PESSOA = Prisma.sql`
  SELECT p.id, p.tipo_pessoa, p.documento, p.nome, p.nome_fantasia, p.eh_cliente, p.eh_fornecedor,
         p.email::text AS email, p.telefone, p.cep, p.logradouro, p.numero, p.complemento, p.bairro,
         p.cidade, p.uf::text AS uf, p.observacoes, p.dados_bancarios_cifrados, p.ativo, p.versao,
         ${CRIADO_EM_MS} AS criado_em
    FROM pessoas p`;

/** Separadores do documento (como na normalização do `Documento`). */
const SEPARADORES_DO_DOCUMENTO = /[.\-/\s]/g;
/** Curingas do LIKE escapados: a busca é literal. */
const CURINGAS_DO_LIKE = /[\\%_]/g;

const FILTRO_DO_PAPEL: Readonly<Record<PapelDaPessoa, Prisma.Sql>> = {
  cliente: Prisma.sql`AND p.eh_cliente`,
  fornecedor: Prisma.sql`AND p.eh_fornecedor`,
};

function camposDaLinha(linha: z.infer<typeof LinhaDaPessoa>): CamposDaPessoa {
  return {
    tipoPessoa: linha.tipo_pessoa,
    documento: linha.documento,
    nome: linha.nome,
    nomeFantasia: linha.nome_fantasia,
    ehCliente: linha.eh_cliente,
    ehFornecedor: linha.eh_fornecedor,
    email: linha.email,
    telefone: linha.telefone,
    cep: linha.cep,
    logradouro: linha.logradouro,
    numero: linha.numero,
    complemento: linha.complemento,
    bairro: linha.bairro,
    cidade: linha.cidade,
    uf: linha.uf,
    observacoes: linha.observacoes,
  };
}

function deLinha(linha: z.infer<typeof LinhaDaPessoa>): DadosDaPessoa {
  return {
    id: linha.id,
    campos: camposDaLinha(linha),
    dadosBancariosCifrados: linha.dados_bancarios_cifrados,
    ativo: linha.ativo,
    versao: linha.versao,
    criadoEm: linha.criado_em,
  };
}

function literalDoLike(texto: string): string {
  return `%${texto.replace(CURINGAS_DO_LIKE, (curinga) => `\\${curinga}`)}%`;
}

/** Nome ou nome fantasia (sem caixa) ou documento (sem máscara, em maiúsculas). */
function filtroDeBusca(busca: string | undefined): Prisma.Sql {
  if (busca === undefined) return Prisma.empty;
  const nome = literalDoLike(busca);
  const documento = busca.replace(SEPARADORES_DO_DOCUMENTO, '').toUpperCase();
  const porDocumento =
    documento === '' ? Prisma.empty : Prisma.sql`OR p.documento LIKE ${literalDoLike(documento)}`;
  return Prisma.sql`AND (p.nome ILIKE ${nome} OR p.nome_fantasia ILIKE ${nome} ${porDocumento})`;
}

function filtroDoPapel(papel: PapelDaPessoa | undefined): Prisma.Sql {
  return papel === undefined ? Prisma.empty : FILTRO_DO_PAPEL[papel];
}

function filtroDoAtivo(ativo: boolean | undefined): Prisma.Sql {
  return ativo === undefined ? Prisma.empty : Prisma.sql`AND p.ativo = ${ativo}`;
}

function depoisDe(apos: PosicaoNaLista | null): Prisma.Sql {
  if (apos === null) return Prisma.empty;
  return Prisma.sql`AND (${CRIADO_EM_MS}, p.id) < (${apos.criadoEm}::timestamptz, ${apos.id}::uuid)`;
}

/**
 * Pessoas (clientes e fornecedores) da empresa ativa, sempre em `comTenant`: o RLS mostra e deixa
 * alterar só as da empresa do contexto, e o `organizacaoId` (do `Ator`) vai em toda consulta. Sem
 * DELETE (o GRANT não dá): a pessoa é desativada.
 */
export class PessoasRepository {
  async listar(tx: Tx, consulta: ConsultaDePessoas): Promise<DadosDaPessoa[]> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_PESSOA}
      WHERE p.organizacao_id = ${consulta.organizacaoId}::uuid
            ${filtroDeBusca(consulta.busca)} ${filtroDoPapel(consulta.papel)}
            ${filtroDoAtivo(consulta.ativo)} ${depoisDe(consulta.apos)}
      ORDER BY ${CRIADO_EM_MS} DESC, p.id DESC
      LIMIT ${consulta.quantos}`;
    return LinhasDaPessoa.parse(linhas).map(deLinha);
  }

  async obter(tx: Tx, chave: ChaveDaPessoa): Promise<DadosDaPessoa | null> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_PESSOA}
      WHERE p.id = ${chave.id}::uuid AND p.organizacao_id = ${chave.organizacaoId}::uuid`;
    const [linha] = LinhasDaPessoa.parse(linhas);
    return linha === undefined ? null : deLinha(linha);
  }

  /** `SELECT ... FOR UPDATE` e a leitura: ações simultâneas sobre a pessoa entram em fila. */
  async travar(tx: Tx, chave: ChaveDaPessoa): Promise<DadosDaPessoa | null> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_PESSOA}
      WHERE p.id = ${chave.id}::uuid AND p.organizacao_id = ${chave.organizacaoId}::uuid
      FOR UPDATE`;
    const [linha] = LinhasDaPessoa.parse(linhas);
    return linha === undefined ? null : deLinha(linha);
  }

  /**
   * `false` se o documento já é de outra pessoa da empresa, ativa ou inativa (`ON CONFLICT DO
   * NOTHING` no único `pessoas_documento_uk`; o pedido simultâneo espera o primeiro terminar).
   */
  async criar(tx: Tx, nova: NovaPessoa): Promise<boolean> {
    const { campos: c } = nova;
    const inseridas = await tx.$executeRaw`
      INSERT INTO pessoas (id, organizacao_id, tipo_pessoa, documento, nome, nome_fantasia, eh_cliente,
                           eh_fornecedor, email, telefone, cep, logradouro, numero, complemento, bairro,
                           cidade, uf, observacoes, dados_bancarios_cifrados)
      VALUES (${nova.id}::uuid, ${nova.organizacaoId}::uuid, ${c.tipoPessoa}, ${c.documento}, ${c.nome},
              ${c.nomeFantasia}, ${c.ehCliente}, ${c.ehFornecedor}, ${c.email}::citext, ${c.telefone},
              ${c.cep}, ${c.logradouro}, ${c.numero}, ${c.complemento}, ${c.bairro}, ${c.cidade}, ${c.uf},
              ${c.observacoes}, ${nova.dadosBancariosCifrados})
      ON CONFLICT (organizacao_id, documento) DO NOTHING`;
    return inseridas === 1;
  }

  /**
   * Todos os campos de cadastro e o cifrado, subindo a `versao`. `false` se a versão mudou desde
   * a leitura. Documento repetido estoura `23505` (`pessoas_documento_uk`): quem chama traduz.
   */
  async atualizar(tx: Tx, alteracao: AlteracaoDaPessoa): Promise<boolean> {
    const { campos: c } = alteracao;
    const alteradas = await tx.$executeRaw`
      UPDATE pessoas
         SET tipo_pessoa = ${c.tipoPessoa}, documento = ${c.documento}, nome = ${c.nome},
             nome_fantasia = ${c.nomeFantasia}, eh_cliente = ${c.ehCliente}, eh_fornecedor = ${c.ehFornecedor},
             email = ${c.email}::citext, telefone = ${c.telefone}, cep = ${c.cep},
             logradouro = ${c.logradouro}, numero = ${c.numero}, complemento = ${c.complemento},
             bairro = ${c.bairro}, cidade = ${c.cidade}, uf = ${c.uf}, observacoes = ${c.observacoes},
             dados_bancarios_cifrados = ${alteracao.dadosBancariosCifrados},
             versao = versao + 1, updated_at = now()
       WHERE id = ${alteracao.id}::uuid AND organizacao_id = ${alteracao.organizacaoId}::uuid
         AND versao = ${alteracao.versao}`;
    return alteradas === 1;
  }

  /** `UPDATE ... WHERE ativo = :de AND versao = :lida`; `false` se a linha mudou. */
  async mudarAtivo(tx: Tx, mudanca: MudancaDeAtivo): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE pessoas SET ativo = ${mudanca.para}, versao = versao + 1, updated_at = now()
       WHERE id = ${mudanca.id}::uuid AND organizacao_id = ${mudanca.organizacaoId}::uuid
         AND ativo = ${mudanca.de} AND versao = ${mudanca.versao}`;
    return alteradas === 1;
  }
}
