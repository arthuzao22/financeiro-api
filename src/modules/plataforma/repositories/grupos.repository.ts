import { z } from 'zod';
import { STATUS_DA_ORGANIZACAO } from '../../../domain/organizacoes/maquina-da-organizacao.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { PosicaoNaLista } from '../../../shared/http/cursor.js';

/** Estados do grupo (CHECK `grupos_economicos_status_ck`). */
export const STATUS_DO_GRUPO = ['ativo', 'inativo'] as const;
/** Estados do vínculo de gestor (CHECK `grupo_usuarios_status_ck`). */
export const STATUS_DO_GESTOR = ['ativo', 'suspenso'] as const;
export type StatusDoGestor = (typeof STATUS_DO_GESTOR)[number];

export interface DadosDoGrupo {
  readonly id: string;
  readonly nome: string;
  /** Nulo só em grupo inativo (dissolvido). */
  readonly titularOrganizacaoId: string | null;
  readonly status: (typeof STATUS_DO_GRUPO)[number];
  readonly versao: number;
  readonly criadoEm: Date;
  readonly atualizadoEm: Date;
}

export interface EmpresaDoGrupo {
  readonly id: string;
  readonly razaoSocial: string;
  readonly nomeFantasia: string;
  readonly status: (typeof STATUS_DA_ORGANIZACAO)[number];
}

export interface GestorDoGrupo {
  readonly usuarioId: string;
  readonly nome: string;
  readonly email: string;
  readonly status: StatusDoGestor;
  readonly desde: Date;
}

/** A empresa travada para entrar ou sair de um grupo. */
export interface EmpresaTravada {
  readonly id: string;
  readonly status: (typeof STATUS_DA_ORGANIZACAO)[number];
  readonly grupoId: string | null;
}

/** O vínculo de gestor travado (nomear de novo ou destituir). */
export interface VinculoDeGestor {
  readonly id: string;
  readonly status: StatusDoGestor;
}

/** Conta achada pelo e-mail (nomear gestor). */
export interface ContaDoGestor {
  readonly id: string;
  readonly ativo: boolean;
}

export interface ConsultaDeGrupos {
  readonly quantos: number;
  readonly apos: PosicaoNaLista | null;
}

export interface NovoGrupo {
  readonly id: string;
  readonly nome: string;
  readonly titularOrganizacaoId: string;
}

export interface EmpresaNoGrupo {
  readonly organizacaoId: string;
  /** null tira a empresa do grupo. */
  readonly grupoId: string | null;
}

export interface ChaveDoGestor {
  readonly grupoId: string;
  readonly usuarioId: string;
}

export interface MudancaDoGestor {
  readonly id: string;
  readonly de: StatusDoGestor;
  readonly para: StatusDoGestor;
}

const LinhaDoGrupo = z.object({
  id: z.uuid(),
  nome: z.string(),
  titular_organizacao_id: z.uuid().nullable(),
  status: z.enum(STATUS_DO_GRUPO),
  versao: z.number().int(),
  criado_em: z.date(),
  atualizado_em: z.date(),
});
const LinhasDoGrupo = z.array(LinhaDoGrupo);
const LinhasDaEmpresa = z.array(
  z.object({
    id: z.uuid(),
    razao_social: z.string(),
    nome_fantasia: z.string(),
    status: z.enum(STATUS_DA_ORGANIZACAO),
  }),
);
const LinhasDoGestor = z.array(
  z.object({
    usuario_id: z.uuid(),
    nome: z.string(),
    email: z.string(),
    status: z.enum(STATUS_DO_GESTOR),
    desde: z.date(),
  }),
);
const LinhasEmpresaTravada = z.array(
  z.object({ id: z.uuid(), status: z.enum(STATUS_DA_ORGANIZACAO), grupo_id: z.uuid().nullable() }),
);
const LinhasVinculo = z.array(z.object({ id: z.uuid(), status: z.enum(STATUS_DO_GESTOR) }));
const LinhasConta = z.array(z.object({ id: z.uuid(), ativo: z.boolean() }));
const LinhasId = z.array(z.object({ id: z.uuid() }));

const CRIADO_EM_MS = Prisma.sql`date_trunc('milliseconds', g.created_at)`;

const SELECT_GRUPO = Prisma.sql`
  SELECT g.id, g.nome, g.titular_organizacao_id, g.status, g.versao, ${CRIADO_EM_MS} AS criado_em,
         g.updated_at AS atualizado_em
    FROM grupos_economicos g`;

function deLinha(linha: z.infer<typeof LinhaDoGrupo>): DadosDoGrupo {
  return {
    id: linha.id,
    nome: linha.nome,
    titularOrganizacaoId: linha.titular_organizacao_id,
    status: linha.status,
    versao: linha.versao,
    criadoEm: linha.criado_em,
    atualizadoEm: linha.atualizado_em,
  };
}

function depoisDe(apos: PosicaoNaLista | null): Prisma.Sql {
  if (apos === null) return Prisma.empty;
  return Prisma.sql`WHERE (${CRIADO_EM_MS}, g.id) < (${apos.criadoEm}::timestamptz, ${apos.id}::uuid)`;
}

/**
 * Grupos econômicos, as empresas deles e os gestores (`grupos_economicos`, `organizacoes.grupo_id`,
 * `grupo_usuarios`), sempre em `comAdmin`: só a plataforma cria e altera grupos e gestores. Sem
 * DELETE (o GRANT não tem): o gestor destituído fica `suspenso`. A FK da titular é adiável: o
 * grupo nasce com a titular e o `grupo_id` dela é gravado na mesma transação.
 */
export class GruposRepository {
  async listar(tx: Tx, consulta: ConsultaDeGrupos): Promise<DadosDoGrupo[]> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_GRUPO} ${depoisDe(consulta.apos)}
      ORDER BY ${CRIADO_EM_MS} DESC, g.id DESC
      LIMIT ${consulta.quantos}`;
    return LinhasDoGrupo.parse(linhas).map(deLinha);
  }

  async obter(tx: Tx, id: string): Promise<DadosDoGrupo | null> {
    const [linha] = LinhasDoGrupo.parse(
      await tx.$queryRaw<unknown[]>`${SELECT_GRUPO} WHERE g.id = ${id}::uuid`,
    );
    return linha === undefined ? null : deLinha(linha);
  }

  /** `SELECT ... FOR UPDATE` no grupo (sempre antes da empresa: ordem fixa) e a leitura. */
  async travar(tx: Tx, id: string): Promise<DadosDoGrupo | null> {
    const linhas = LinhasId.parse(
      await tx.$queryRaw<unknown[]>`SELECT id FROM grupos_economicos WHERE id = ${id}::uuid FOR UPDATE`,
    );
    if (linhas.length === 0) return null;
    return this.obter(tx, id);
  }

  /** Empresas do grupo, por razão social. */
  async empresas(tx: Tx, grupoId: string): Promise<EmpresaDoGrupo[]> {
    const linhas = LinhasDaEmpresa.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT id, razao_social, nome_fantasia, status FROM organizacoes
         WHERE grupo_id = ${grupoId}::uuid ORDER BY razao_social, id`,
    );
    return linhas.map((linha) => ({
      id: linha.id,
      razaoSocial: linha.razao_social,
      nomeFantasia: linha.nome_fantasia,
      status: linha.status,
    }));
  }

  /** Gestores do grupo (ativos e destituídos), por nome. */
  async gestores(tx: Tx, grupoId: string): Promise<GestorDoGrupo[]> {
    const linhas = LinhasDoGestor.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT gu.usuario_id, u.nome, lower(u.email::text) AS email, gu.status, gu.created_at AS desde
          FROM grupo_usuarios gu
          JOIN usuarios u ON u.id = gu.usuario_id
         WHERE gu.grupo_id = ${grupoId}::uuid
         ORDER BY u.nome, gu.usuario_id`,
    );
    return linhas.map((linha) => ({
      usuarioId: linha.usuario_id,
      nome: linha.nome,
      email: linha.email,
      status: linha.status,
      desde: linha.desde,
    }));
  }

  /** `SELECT ... FOR UPDATE` na empresa; null se não existe. */
  async travarEmpresa(tx: Tx, organizacaoId: string): Promise<EmpresaTravada | null> {
    const [linha] = LinhasEmpresaTravada.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT id, status, grupo_id FROM organizacoes WHERE id = ${organizacaoId}::uuid FOR UPDATE`,
    );
    if (linha === undefined) return null;
    return { id: linha.id, status: linha.status, grupoId: linha.grupo_id };
  }

  /** Grupo `ativo` com a titular (a FK da titular só é conferida no COMMIT). */
  async criar(tx: Tx, novo: NovoGrupo): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO grupos_economicos (id, nome, titular_organizacao_id)
      VALUES (${novo.id}::uuid, ${novo.nome}, ${novo.titularOrganizacaoId}::uuid)`;
  }

  /** Põe ou tira a empresa do grupo e sobe a versão dela. */
  async definirGrupoDaEmpresa(tx: Tx, mudanca: EmpresaNoGrupo): Promise<void> {
    await tx.$executeRaw`
      UPDATE organizacoes SET grupo_id = ${mudanca.grupoId}::uuid, versao = versao + 1, updated_at = now()
       WHERE id = ${mudanca.organizacaoId}::uuid`;
  }

  /** Conta pelo e-mail (o admin lê `usuarios`). */
  async contaPorEmail(tx: Tx, email: string): Promise<ContaDoGestor | null> {
    const [linha] = LinhasConta.parse(
      await tx.$queryRaw<unknown[]>`SELECT id, ativo FROM usuarios WHERE email = ${email}::citext`,
    );
    return linha ?? null;
  }

  /** O vínculo do usuário com o grupo, travado; null se nunca foi gestor dele. */
  async travarGestor(tx: Tx, chave: ChaveDoGestor): Promise<VinculoDeGestor | null> {
    const [linha] = LinhasVinculo.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT id, status FROM grupo_usuarios
         WHERE grupo_id = ${chave.grupoId}::uuid AND usuario_id = ${chave.usuarioId}::uuid
         FOR UPDATE`,
    );
    return linha ?? null;
  }

  /** Vínculo `gestor_grupo` ativo. `false` se o par já existe (corrida com outro pedido). */
  async criarGestor(tx: Tx, novo: ChaveDoGestor & { readonly id: string }): Promise<boolean> {
    const { count } = await tx.grupoUsuario.createMany({
      data: [{ id: novo.id, grupoId: novo.grupoId, usuarioId: novo.usuarioId, papel: 'gestor_grupo' }],
      skipDuplicates: true,
    });
    return count === 1;
  }

  /** `UPDATE ... WHERE status = :de`, subindo a versão; `false` se a linha mudou. */
  async mudarStatusDoGestor(tx: Tx, mudanca: MudancaDoGestor): Promise<boolean> {
    const { count } = await tx.grupoUsuario.updateMany({
      where: { id: mudanca.id, status: mudanca.de },
      data: { status: mudanca.para, versao: { increment: 1 } },
    });
    return count === 1;
  }
}
