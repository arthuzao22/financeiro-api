import { z } from 'zod';
import type { AssinaturaDatada } from '../../../domain/assinaturas/assinatura-datada.js';
import type { TitularDaAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import { Vigencia } from '../../../domain/assinaturas/vigencia.js';
import { STATUS_DA_ORGANIZACAO } from '../../../domain/organizacoes/maquina-da-organizacao.js';
import { ehContratavel, type Modulo } from '../../../domain/permissoes/modulos.js';
import { ModulosDoPlano } from '../../../domain/planos/modulos-do-plano.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro, FORMATO_DINHEIRO } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { identificador } from '../../../infra/db/sql.js';

/** Quem assina: a empresa (`organizacao_id`) ou o grupo (`grupo_id`). */
export interface ChaveDoTitular {
  readonly tipo: TitularDaAssinatura;
  readonly id: string;
}

export interface EmpresaDoTitular {
  readonly id: string;
  readonly status: (typeof STATUS_DA_ORGANIZACAO)[number];
  readonly fuso: string;
  readonly grupoId: string | null;
}

export interface GrupoDoTitular {
  readonly id: string;
  readonly ativo: boolean;
  /** Fuso da empresa titular (nulo em grupo dissolvido, sem titular). */
  readonly fuso: string | null;
}

/** Empresa membro (P-16): id e fuso. */
export interface EmpresaMembro {
  readonly id: string;
  readonly fuso: string;
}

/** Uma assinatura com o plano, para a resposta e a auditoria. */
export interface AssinaturaGravada extends AssinaturaDatada {
  readonly titular: TitularDaAssinatura;
  readonly organizacaoId: string | null;
  readonly grupoId: string | null;
  readonly plano: { readonly id: string; readonly codigo: string; readonly nome: string };
  readonly mensalidade: Dinheiro;
  readonly diaVencimento: number;
  readonly modulosExtra: readonly Modulo[];
  readonly observacoes: string | null;
  readonly criadaPor: string;
  readonly versao: number;
  readonly criadoEm: Date;
  readonly atualizadoEm: Date;
}

/** Assinatura datada com o plano (a última versão decide `plano_inativo`). */
export interface AssinaturaDoTitular extends AssinaturaDatada {
  readonly planoId: string;
}

export interface PlanoTravado {
  readonly id: string;
  readonly ativo: boolean;
  readonly mensalidade: Dinheiro;
  readonly modulos: ModulosDoPlano;
}

/** As condições que o POST grava (no INSERT e no UPDATE do mesmo dia). */
export interface CondicoesDaAssinatura {
  readonly planoId: string;
  readonly mensalidade: Dinheiro;
  readonly diaVencimento: number;
  readonly modulosExtra: readonly Modulo[];
  readonly observacoes: string | null;
}

export interface NovaAssinatura extends CondicoesDaAssinatura {
  readonly id: string;
  readonly titular: ChaveDoTitular;
  readonly vigenteDe: DataDeNegocio;
  readonly criadaPor: string;
}

const COLUNAS_DO_TITULAR = ['organizacao_id', 'grupo_id'] as const;

const LinhasDatadas = z.array(
  z.object({ id: z.uuid(), plano_id: z.uuid(), vigente_de: z.string(), vigente_ate: z.string().nullable() }),
);
const LinhasDaEmpresa = z.array(
  z.object({
    id: z.uuid(),
    status: z.enum(STATUS_DA_ORGANIZACAO),
    fuso: z.string(),
    grupo_id: z.uuid().nullable(),
  }),
);
const LinhasDoGrupo = z.array(z.object({ id: z.uuid(), status: z.string(), fuso: z.string().nullable() }));
const LinhasMembro = z.array(z.object({ id: z.uuid(), fuso: z.string() }));
const LinhasDoPlano = z.array(
  z.object({
    id: z.uuid(),
    ativo: z.boolean(),
    mensalidade: z.string().regex(FORMATO_DINHEIRO),
    modulos: z.array(z.string()),
  }),
);
const LinhaGravada = z.object({
  id: z.uuid(),
  organizacao_id: z.uuid().nullable(),
  grupo_id: z.uuid().nullable(),
  plano_id: z.uuid(),
  plano_codigo: z.string(),
  plano_nome: z.string(),
  mensalidade: z.string().regex(FORMATO_DINHEIRO),
  dia_vencimento: z.number().int(),
  modulos_extra: z.array(z.string()),
  vigente_de: z.string(),
  vigente_ate: z.string().nullable(),
  observacoes: z.string().nullable(),
  criada_por: z.uuid(),
  versao: z.number().int(),
  criado_em: z.date(),
  atualizado_em: z.date(),
});
const LinhasGravadas = z.array(LinhaGravada);

const SELECT_GRAVADA = Prisma.sql`
  SELECT a.id, a.organizacao_id, a.grupo_id, a.plano_id, p.codigo AS plano_codigo, p.nome AS plano_nome,
         a.mensalidade::text AS mensalidade, a.dia_vencimento::int AS dia_vencimento,
         COALESCE(a.modulos_extra, '{}'::text[]) AS modulos_extra,
         to_char(a.vigente_de, 'YYYY-MM-DD') AS vigente_de, to_char(a.vigente_ate, 'YYYY-MM-DD') AS vigente_ate,
         a.observacoes, a.criada_por, a.versao, a.created_at AS criado_em, a.updated_at AS atualizado_em
    FROM assinaturas_plataforma a
    JOIN planos p ON p.id = a.plano_id`;

function colunaDo(titular: ChaveDoTitular): Prisma.Sql {
  return identificador(titular.tipo === 'empresa' ? 'organizacao_id' : 'grupo_id', COLUNAS_DO_TITULAR);
}

function trava(travar: boolean): Prisma.Sql {
  return travar ? Prisma.sql`FOR UPDATE` : Prisma.empty;
}

function deGravada(linha: z.infer<typeof LinhaGravada>): AssinaturaGravada {
  return {
    id: linha.id,
    titular: linha.grupo_id === null ? 'empresa' : 'grupo',
    organizacaoId: linha.organizacao_id,
    grupoId: linha.grupo_id,
    plano: { id: linha.plano_id, codigo: linha.plano_codigo, nome: linha.plano_nome },
    mensalidade: Dinheiro.deTexto(linha.mensalidade),
    diaVencimento: linha.dia_vencimento,
    modulosExtra: ModulosDoPlano.de(linha.modulos_extra.filter(ehContratavel)).listar(),
    vigencia: Vigencia.deTextos(linha.vigente_de, linha.vigente_ate),
    observacoes: linha.observacoes,
    criadaPor: linha.criada_por,
    versao: linha.versao,
    criadoEm: linha.criado_em,
    atualizadoEm: linha.atualizado_em,
  };
}

/**
 * `assinaturas_plataforma` pela plataforma (S2.6, D39), sempre em `comAdmin` (o RLS só deixa a
 * plataforma gravar; o GRANT de UPDATE não inclui as datas de início nem o titular). Travas na
 * ordem fixa do service: titular → assinaturas do titular → `planos FOR SHARE`.
 */
export class AssinaturasDaPlataformaRepository {
  async empresa(tx: Tx, id: string, travar: boolean): Promise<EmpresaDoTitular | null> {
    const [linha] = LinhasDaEmpresa.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT id, status, fuso, grupo_id FROM organizacoes WHERE id = ${id}::uuid ${trava(travar)}`,
    );
    if (linha === undefined) return null;
    return { id: linha.id, status: linha.status, fuso: linha.fuso, grupoId: linha.grupo_id };
  }

  /** O grupo com o fuso da titular; `travar` faz `FOR UPDATE` só no grupo. */
  async grupo(tx: Tx, id: string, travar: boolean): Promise<GrupoDoTitular | null> {
    const lock = travar ? Prisma.sql`FOR UPDATE OF g` : Prisma.empty;
    const [linha] = LinhasDoGrupo.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT g.id, g.status, o.fuso FROM grupos_economicos g
          LEFT JOIN organizacoes o ON o.id = g.titular_organizacao_id
         WHERE g.id = ${id}::uuid ${lock}`,
    );
    if (linha === undefined) return null;
    return { id: linha.id, ativo: linha.status === 'ativo', fuso: linha.fuso };
  }

  /** Empresas do grupo, travadas na ordem do id (P-16). */
  async travarMembros(tx: Tx, grupoId: string): Promise<EmpresaMembro[]> {
    return LinhasMembro.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT id, fuso FROM organizacoes WHERE grupo_id = ${grupoId}::uuid ORDER BY id FOR UPDATE`,
    );
  }

  /** As empresas pelo id (já travadas por quem chama), com o fuso. */
  async membros(tx: Tx, ids: readonly string[]): Promise<EmpresaMembro[]> {
    return LinhasMembro.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT id, fuso FROM organizacoes WHERE id = ANY(${[...ids]}::uuid[]) ORDER BY id`,
    );
  }

  /** Assinaturas do titular, da mais recente para a mais antiga (`vigente_de`). */
  async datadas(tx: Tx, titular: ChaveDoTitular, travar: boolean): Promise<AssinaturaDoTitular[]> {
    const linhas = LinhasDatadas.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT id, plano_id, to_char(vigente_de, 'YYYY-MM-DD') AS vigente_de,
               to_char(vigente_ate, 'YYYY-MM-DD') AS vigente_ate
          FROM assinaturas_plataforma
         WHERE ${colunaDo(titular)} = ${titular.id}::uuid
         ORDER BY vigente_de DESC, id ${trava(travar)}`,
    );
    return linhas.map((linha) => ({
      id: linha.id,
      planoId: linha.plano_id,
      vigencia: Vigencia.deTextos(linha.vigente_de, linha.vigente_ate),
    }));
  }

  /** `SELECT ... FOR SHARE` no plano: a retirada de módulo (PATCH do plano) espera esta transação. */
  async travarPlano(tx: Tx, id: string): Promise<PlanoTravado | null> {
    const [linha] = LinhasDoPlano.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT p.id, p.ativo, p.mensalidade::text AS mensalidade,
               ARRAY(SELECT pm.modulo FROM plano_modulos pm WHERE pm.plano_id = p.id) AS modulos
          FROM planos p WHERE p.id = ${id}::uuid FOR SHARE OF p`,
    );
    if (linha === undefined) return null;
    return {
      id: linha.id,
      ativo: linha.ativo,
      mensalidade: Dinheiro.deTexto(linha.mensalidade),
      modulos: ModulosDoPlano.de(linha.modulos.filter(ehContratavel)),
    };
  }

  async inserir(tx: Tx, nova: NovaAssinatura): Promise<void> {
    const empresa = nova.titular.tipo === 'empresa' ? nova.titular.id : null;
    const grupo = nova.titular.tipo === 'grupo' ? nova.titular.id : null;
    await tx.$executeRaw`
      INSERT INTO assinaturas_plataforma
        (id, organizacao_id, grupo_id, plano_id, mensalidade, modulos_extra, vigente_de, dia_vencimento,
         observacoes, criada_por)
      VALUES (${nova.id}::uuid, ${empresa}::uuid, ${grupo}::uuid, ${nova.planoId}::uuid,
              ${nova.mensalidade.paraDecimal()}::numeric, ${[...nova.modulosExtra]}::text[],
              ${nova.vigenteDe.paraTexto()}::date, ${nova.diaVencimento}::smallint, ${nova.observacoes},
              ${nova.criadaPor}::uuid)`;
  }

  /** Troca as condições (mesmo `vigente_de`) e sobe a versão. */
  async alterarCondicoes(tx: Tx, id: string, condicoes: CondicoesDaAssinatura): Promise<void> {
    await tx.$executeRaw`
      UPDATE assinaturas_plataforma
         SET plano_id = ${condicoes.planoId}::uuid, mensalidade = ${condicoes.mensalidade.paraDecimal()}::numeric,
             modulos_extra = ${[...condicoes.modulosExtra]}::text[],
             dia_vencimento = ${condicoes.diaVencimento}::smallint, observacoes = ${condicoes.observacoes},
             versao = versao + 1, updated_at = now()
       WHERE id = ${id}::uuid`;
  }

  /** Define o último dia da vigência e sobe a versão. */
  async definirFim(tx: Tx, id: string, ate: DataDeNegocio): Promise<void> {
    await tx.$executeRaw`
      UPDATE assinaturas_plataforma
         SET vigente_ate = ${ate.paraTexto()}::date, versao = versao + 1, updated_at = now()
       WHERE id = ${id}::uuid`;
  }

  async obter(tx: Tx, id: string): Promise<AssinaturaGravada | null> {
    const [linha] = LinhasGravadas.parse(
      await tx.$queryRaw<unknown[]>`${SELECT_GRAVADA} WHERE a.id = ${id}::uuid`,
    );
    return linha === undefined ? null : deGravada(linha);
  }

  /** Todas do titular, por `vigente_de` decrescente. */
  async listar(tx: Tx, titular: ChaveDoTitular): Promise<AssinaturaGravada[]> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_GRAVADA}
      WHERE a.${colunaDo(titular)} = ${titular.id}::uuid ORDER BY a.vigente_de DESC, a.id`;
    return LinhasGravadas.parse(linhas).map(deGravada);
  }
}
