import { z } from 'zod';
import {
  STATUS_DA_ORGANIZACAO,
  type StatusDaOrganizacao,
} from '../../../domain/organizacoes/maquina-da-organizacao.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { PosicaoNaLista } from '../../../shared/http/cursor.js';
import type { CamposEditaveisDaOrganizacao } from '../../organizacoes/validators/atualizar-organizacao.validator.js';

/** Origem do cadastro (CHECK `organizacoes_origem_cadastro_ck`). */
const ORIGENS = ['plataforma', 'auto'] as const;

/** A empresa como a plataforma a vê: tudo, inclusive origem, aprovação e documento em claro. */
export interface DadosDaOrganizacaoNaPlataforma extends Readonly<CamposEditaveisDaOrganizacao> {
  readonly id: string;
  readonly documento: string;
  readonly status: StatusDaOrganizacao;
  readonly grupoId: string | null;
  readonly origemCadastro: (typeof ORIGENS)[number];
  readonly aprovadoPor: string | null;
  readonly aprovadoEm: Date | null;
  /**
   * Autocadastro (S2.5): o e-mail do admin de origem (o primeiro vínculo da empresa) já foi
   * verificado pelo link. Empresa criada pela plataforma: sempre true (não há o que confirmar).
   */
  readonly cadastroConfirmado: boolean;
  readonly versao: number;
  readonly criadoEm: Date;
  readonly atualizadoEm: Date;
}

export interface ConsultaDeOrganizacoes {
  /** Lê um a mais para saber se há próxima página. */
  readonly quantos: number;
  readonly apos: PosicaoNaLista | null;
  readonly status?: StatusDaOrganizacao | undefined;
  readonly busca?: string | undefined;
}

/** Empresa criada pela plataforma: já `ativa`, aprovada pelo admin que a criou. */
export interface NovaOrganizacao extends Readonly<CamposEditaveisDaOrganizacao> {
  readonly id: string;
  readonly documento: string;
  readonly aprovadoPor: string;
}

/** Mudança de status com trava otimista; `aprovadoPor` preenche a aprovação no mesmo UPDATE. */
export interface MudancaDeStatusDaOrganizacao {
  readonly id: string;
  readonly versao: number;
  readonly de: StatusDaOrganizacao;
  readonly para: StatusDaOrganizacao;
  readonly aprovadoPor: string | null;
}

/** O primeiro admin convidado (vínculo `convidado`, papel `admin_empresa`) da empresa. */
export interface AdminConvidado {
  readonly vinculoId: string;
  readonly usuarioId: string;
  /** Conta ativa: só então o e-mail sai. */
  readonly ativo: boolean;
}

const LinhaDaOrganizacao = z.object({
  id: z.uuid(),
  razao_social: z.string(),
  nome_fantasia: z.string(),
  documento: z.string(),
  email: z.string().nullable(),
  telefone: z.string().nullable(),
  cep: z.string().nullable(),
  logradouro: z.string().nullable(),
  numero: z.string().nullable(),
  complemento: z.string().nullable(),
  bairro: z.string().nullable(),
  cidade: z.string().nullable(),
  uf: z.string().nullable(),
  fuso: z.string(),
  status: z.enum(STATUS_DA_ORGANIZACAO),
  grupo_id: z.uuid().nullable(),
  origem_cadastro: z.enum(ORIGENS),
  aprovado_por: z.uuid().nullable(),
  aprovado_em: z.date().nullable(),
  cadastro_confirmado: z.boolean(),
  versao: z.number().int(),
  criado_em: z.date(),
  atualizado_em: z.date(),
});

const LinhasDaOrganizacao = z.array(LinhaDaOrganizacao);
const LinhasId = z.array(z.object({ id: z.uuid() }));
const LinhasAdminConvidado = z.array(
  z.object({ vinculo_id: z.uuid(), usuario_id: z.uuid(), ativo: z.boolean() }),
);

/** O cursor guarda milissegundos; `created_at` tem microssegundos (mesmo corte na ordem e no filtro). */
const CRIADO_EM_MS = Prisma.sql`date_trunc('milliseconds', o.created_at)`;

/**
 * Critério do `cadastro_confirmado` (S2.5): empresa de origem `auto` cujo primeiro vínculo (o do
 * autocadastro, criado junto com a empresa) é de um usuário com `email_verificado_em` preenchido.
 * O e-mail só é verificado consumindo o link no banco (trigger de `usuarios`).
 */
const CADASTRO_CONFIRMADO = Prisma.sql`(o.origem_cadastro <> 'auto' OR EXISTS (
    SELECT 1
      FROM (SELECT ou.usuario_id FROM organizacao_usuarios ou
             WHERE ou.organizacao_id = o.id ORDER BY ou.created_at, ou.id LIMIT 1) primeiro
      JOIN usuarios u ON u.id = primeiro.usuario_id
     WHERE u.email_verificado_em IS NOT NULL))`;

const SELECT_ORGANIZACAO = Prisma.sql`
  SELECT o.id, o.razao_social, o.nome_fantasia, o.documento, o.email::text AS email, o.telefone,
         o.cep, o.logradouro, o.numero, o.complemento, o.bairro, o.cidade, o.uf, o.fuso, o.status,
         o.grupo_id, o.origem_cadastro, o.aprovado_por, o.aprovado_em, o.versao,
         ${CADASTRO_CONFIRMADO} AS cadastro_confirmado,
         ${CRIADO_EM_MS} AS criado_em, o.updated_at AS atualizado_em
    FROM organizacoes o`;

/** Separadores do documento (como na normalização do `Documento`). */
const SEPARADORES_DO_DOCUMENTO = /[.\-/\s]/g;
/** Curingas do LIKE escapados: a busca é literal. */
const CURINGAS_DO_LIKE = /[\\%_]/g;

function deLinha(linha: z.infer<typeof LinhaDaOrganizacao>): DadosDaOrganizacaoNaPlataforma {
  return {
    id: linha.id,
    razaoSocial: linha.razao_social,
    nomeFantasia: linha.nome_fantasia,
    documento: linha.documento,
    email: linha.email,
    telefone: linha.telefone,
    cep: linha.cep,
    logradouro: linha.logradouro,
    numero: linha.numero,
    complemento: linha.complemento,
    bairro: linha.bairro,
    cidade: linha.cidade,
    uf: linha.uf,
    fuso: linha.fuso,
    status: linha.status,
    grupoId: linha.grupo_id,
    origemCadastro: linha.origem_cadastro,
    aprovadoPor: linha.aprovado_por,
    aprovadoEm: linha.aprovado_em,
    cadastroConfirmado: linha.cadastro_confirmado,
    versao: linha.versao,
    criadoEm: linha.criado_em,
    atualizadoEm: linha.atualizado_em,
  };
}

function literalDoLike(texto: string): string {
  return `%${texto.replace(CURINGAS_DO_LIKE, (curinga) => `\\${curinga}`)}%`;
}

/** Razão social ou nome fantasia (sem caixa) ou documento (sem máscara, em maiúsculas). */
function filtroDeBusca(busca: string | undefined): Prisma.Sql {
  if (busca === undefined) return Prisma.empty;
  const nome = literalDoLike(busca);
  const documento = busca.replace(SEPARADORES_DO_DOCUMENTO, '').toUpperCase();
  const porDocumento =
    documento === '' ? Prisma.empty : Prisma.sql`OR o.documento LIKE ${literalDoLike(documento)}`;
  return Prisma.sql`AND (o.razao_social ILIKE ${nome} OR o.nome_fantasia ILIKE ${nome} ${porDocumento})`;
}

function filtroDeStatus(status: StatusDaOrganizacao | undefined): Prisma.Sql {
  return status === undefined ? Prisma.empty : Prisma.sql`AND o.status = ${status}`;
}

function depoisDe(apos: PosicaoNaLista | null): Prisma.Sql {
  if (apos === null) return Prisma.empty;
  return Prisma.sql`AND (${CRIADO_EM_MS}, o.id) < (${apos.criadoEm}::timestamptz, ${apos.id}::uuid)`;
}

function aprovacao(aprovadoPor: string | null): Prisma.Sql {
  if (aprovadoPor === null) return Prisma.empty;
  return Prisma.sql`, aprovado_por = ${aprovadoPor}::uuid, aprovado_em = now()`;
}

/**
 * Empresas de toda a plataforma (`organizacoes`), sempre em `comAdmin`: o RLS deixa o admin ler e
 * gravar qualquer uma, e o trigger `organizacoes_proteger_colunas` só deixa a plataforma mudar
 * status, grupo e aprovação. Inserção sem RETURNING.
 */
export class OrganizacoesDaPlataformaRepository {
  async listar(tx: Tx, consulta: ConsultaDeOrganizacoes): Promise<DadosDaOrganizacaoNaPlataforma[]> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_ORGANIZACAO}
      WHERE true ${filtroDeStatus(consulta.status)} ${filtroDeBusca(consulta.busca)}
            ${depoisDe(consulta.apos)}
      ORDER BY ${CRIADO_EM_MS} DESC, o.id DESC
      LIMIT ${consulta.quantos}`;
    return LinhasDaOrganizacao.parse(linhas).map(deLinha);
  }

  async obter(tx: Tx, id: string): Promise<DadosDaOrganizacaoNaPlataforma | null> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_ORGANIZACAO} WHERE o.id = ${id}::uuid`;
    const [linha] = LinhasDaOrganizacao.parse(linhas);
    return linha === undefined ? null : deLinha(linha);
  }

  /** `SELECT ... FOR UPDATE` e a leitura: ações simultâneas sobre a empresa entram em fila. */
  async travar(tx: Tx, id: string): Promise<DadosDaOrganizacaoNaPlataforma | null> {
    const linhas = LinhasId.parse(
      await tx.$queryRaw<unknown[]>`SELECT id FROM organizacoes WHERE id = ${id}::uuid FOR UPDATE`,
    );
    if (linhas.length === 0) return null;
    return this.obter(tx, id);
  }

  /**
   * `false` se o documento já é de uma empresa não rejeitada (`ON CONFLICT DO NOTHING` no índice
   * parcial `organizacoes_documento_uk`, `WHERE status <> 'rejeitada'`: o predicado é obrigatório
   * para o Postgres inferir o índice; rejeitar libera o documento).
   */
  async criar(tx: Tx, nova: NovaOrganizacao): Promise<boolean> {
    const inseridas = await tx.$executeRaw`
      INSERT INTO organizacoes (id, razao_social, nome_fantasia, documento, email, telefone, cep,
                                logradouro, numero, complemento, bairro, cidade, uf, fuso, status,
                                origem_cadastro, aprovado_por, aprovado_em)
      VALUES (${nova.id}::uuid, ${nova.razaoSocial}, ${nova.nomeFantasia}, ${nova.documento},
              ${nova.email}::citext, ${nova.telefone}, ${nova.cep}, ${nova.logradouro}, ${nova.numero},
              ${nova.complemento}, ${nova.bairro}, ${nova.cidade}, ${nova.uf}, ${nova.fuso}, 'ativa',
              'plataforma', ${nova.aprovadoPor}::uuid, now())
      ON CONFLICT (documento) WHERE status <> 'rejeitada' DO NOTHING`;
    return inseridas === 1;
  }

  /** `UPDATE ... WHERE status = :de AND versao = :lida`; `false` se a linha mudou. */
  async mudarStatus(tx: Tx, mudanca: MudancaDeStatusDaOrganizacao): Promise<boolean> {
    const { id, versao, de, para } = mudanca;
    const alteradas = await tx.$executeRaw`
      UPDATE organizacoes
         SET status = ${para}, versao = versao + 1, updated_at = now() ${aprovacao(mudanca.aprovadoPor)}
       WHERE id = ${id}::uuid AND status = ${de} AND versao = ${versao}`;
    return alteradas === 1;
  }

  /** O vínculo `convidado` mais antigo com papel `admin_empresa` da empresa (o primeiro admin). */
  async primeiroAdminConvidado(tx: Tx, organizacaoId: string): Promise<AdminConvidado | null> {
    const [linha] = LinhasAdminConvidado.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT ou.id AS vinculo_id, ou.usuario_id, u.ativo
          FROM organizacao_usuarios ou
          JOIN usuarios u ON u.id = ou.usuario_id
         WHERE ou.organizacao_id = ${organizacaoId}::uuid
           AND ou.status = 'convidado' AND ou.papel = 'admin_empresa'
         ORDER BY ou.created_at, ou.id
         LIMIT 1`,
    );
    if (linha === undefined) return null;
    return { vinculoId: linha.vinculo_id, usuarioId: linha.usuario_id, ativo: linha.ativo };
  }
}
