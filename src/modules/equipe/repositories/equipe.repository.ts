import { z } from 'zod';
import { MARCADOR_SENHA_INUTILIZAVEL } from '../../../domain/autenticacao/politica-de-senha.js';
import {
  PAPEIS,
  permissoesDaEmpresa,
  type Papel,
  type PermissaoDaEmpresa,
} from '../../../domain/permissoes/catalogo.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import type { PosicaoNaLista } from '../../../shared/http/cursor.js';
import { normalizarPermissoes } from '../validators/permissoes-do-membro.js';

/** Estados do vínculo (CHECK `organizacao_usuarios_status_ck`). */
export const STATUS_DO_MEMBRO = ['convidado', 'ativo', 'suspenso'] as const;
export type StatusDoMembro = (typeof STATUS_DO_MEMBRO)[number];

/** Um vínculo da empresa com os dados do usuário que o RLS deixa ver. */
export interface DadosDoMembro {
  readonly id: string;
  readonly usuarioId: string;
  /**
   * null enquanto o vínculo está `convidado`: o RLS de `usuarios` só mostra à empresa colegas com
   * vínculo não convidado (`docs/02` §5.4).
   */
  readonly nome: string | null;
  readonly email: string | null;
  readonly papel: Papel;
  readonly status: StatusDoMembro;
  readonly permissoesExtra: readonly PermissaoDaEmpresa[];
  readonly permissoesNegadas: readonly PermissaoDaEmpresa[];
  readonly versao: number;
  readonly criadoEm: Date;
}

export interface ChaveDoMembro {
  readonly organizacaoId: string;
  readonly id: string;
}

export interface ChaveDoUsuarioNaEmpresa {
  readonly organizacaoId: string;
  readonly usuarioId: string;
}

export interface ConsultaDaEquipe {
  readonly organizacaoId: string;
  /** Lê um a mais para saber se há próxima página. */
  readonly quantos: number;
  readonly apos: PosicaoNaLista | null;
}

/** Papel e permissões gravados juntos (convite, reenvio e alteração). */
export interface AcessoDoMembro {
  readonly papel: Papel;
  readonly permissoesExtra: readonly PermissaoDaEmpresa[];
  readonly permissoesNegadas: readonly PermissaoDaEmpresa[];
}

export interface NovoVinculo extends ChaveDoUsuarioNaEmpresa, AcessoDoMembro {
  readonly id: string;
}

export interface NovoUsuarioConvidado {
  readonly id: string;
  readonly nome: string;
  readonly email: string;
}

/** Usuário da plataforma achado pelo e-mail (`auth_usuario_por_email`). */
export interface UsuarioDoEmail {
  readonly id: string;
  readonly ativo: boolean;
}

/** Mudança com trava otimista: só grava se a linha ainda está na versão lida. */
export interface AlteracaoDoAcesso extends ChaveDoMembro {
  readonly versao: number;
  readonly acesso: AcessoDoMembro;
}

export interface MudancaDeStatusDoMembro extends ChaveDoMembro {
  readonly versao: number;
  readonly de: StatusDoMembro;
  readonly para: StatusDoMembro;
}

export interface ConsultaDeConvites {
  readonly organizacaoId: string;
  readonly desde: Date;
}

export interface ConsultaDoVinculo extends ConsultaDeConvites {
  readonly vinculoId: string;
}

/** Ritmo do reenvio de um vínculo (D32 (l)). */
export interface HistoricoDoConvite {
  /** Último `equipe.convidar` ou `equipe.reenviar_convite` do vínculo; null se nenhum. */
  readonly ultimoEm: Date | null;
  readonly reenviosNaJanela: number;
}

const LinhaDoMembro = z.object({
  id: z.uuid(),
  usuario_id: z.uuid(),
  nome: z.string().nullable(),
  email: z.string().nullable(),
  papel: z.enum(PAPEIS),
  status: z.enum(STATUS_DO_MEMBRO),
  permissoes_extra: z.array(z.string()),
  permissoes_negadas: z.array(z.string()),
  versao: z.number().int(),
  criado_em: z.date(),
});

const LinhasDoMembro = z.array(LinhaDoMembro);
const LinhasId = z.array(z.object({ id: z.uuid() }));
const LinhasUsuario = z.array(z.object({ id: z.uuid(), ativo: z.boolean() }));
const LinhasContagem = z.array(z.object({ total: z.number().int() }));
const LinhasEmailDoConvidado = z.array(z.object({ vinculo_id: z.uuid(), email: z.string() }));
const LinhasHistorico = z.array(z.object({ ultimo_em: z.date().nullable(), reenvios: z.number().int() }));

/** Ações de auditoria que contam no ritmo do convite (D32 (l)). */
export const ACAO_CONVIDAR = 'equipe.convidar';
export const ACAO_REENVIAR = 'equipe.reenviar_convite';

/** Senha inutilizável do usuário criado pelo convite (o RLS só deixa a empresa criar assim). */
const SENHA_DO_CONVIDADO = `${MARCADOR_SENHA_INUTILIZAVEL}convite`;

/**
 * O cursor guarda milissegundos (`Cursor`); `created_at` tem microssegundos. A ordem e a
 * comparação usam o mesmo corte, para não pular nem repetir linha entre páginas.
 */
const CRIADO_EM_MS = Prisma.sql`date_trunc('milliseconds', ou.created_at)`;

const SELECT_MEMBRO = Prisma.sql`
  SELECT ou.id, ou.usuario_id, u.nome, u.email::text AS email, ou.papel, ou.status,
         ou.permissoes_extra, ou.permissoes_negadas, ou.versao, ${CRIADO_EM_MS} AS criado_em
    FROM organizacao_usuarios ou
    LEFT JOIN usuarios u ON u.id = ou.usuario_id`;

function deLinha(linha: z.infer<typeof LinhaDoMembro>): DadosDoMembro {
  return {
    id: linha.id,
    usuarioId: linha.usuario_id,
    nome: linha.nome,
    email: linha.email,
    papel: linha.papel,
    status: linha.status,
    permissoesExtra: normalizarPermissoes(permissoesDaEmpresa(linha.permissoes_extra)),
    permissoesNegadas: normalizarPermissoes(permissoesDaEmpresa(linha.permissoes_negadas)),
    versao: linha.versao,
    criadoEm: linha.criado_em,
  };
}

function depoisDe(apos: PosicaoNaLista | null): Prisma.Sql {
  if (apos === null) return Prisma.empty;
  return Prisma.sql`AND (${CRIADO_EM_MS}, ou.id) < (${apos.criadoEm}::timestamptz, ${apos.id}::uuid)`;
}

/**
 * Vínculos da empresa ativa (`organizacao_usuarios`), sempre em `comTenant`: o RLS mostra e deixa
 * alterar só os da empresa do contexto, e o `organizacaoId` (do `Ator`) vai em toda consulta. A
 * leitura junta `usuarios` com LEFT JOIN: o convidado aparece sem nome e e-mail.
 */
export class EquipeRepository {
  async listar(tx: Tx, consulta: ConsultaDaEquipe): Promise<DadosDoMembro[]> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_MEMBRO}
      WHERE ou.organizacao_id = ${consulta.organizacaoId}::uuid ${depoisDe(consulta.apos)}
      ORDER BY ${CRIADO_EM_MS} DESC, ou.id DESC
      LIMIT ${consulta.quantos}`;
    return LinhasDoMembro.parse(linhas).map(deLinha);
  }

  async obter(tx: Tx, chave: ChaveDoMembro): Promise<DadosDoMembro | null> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_MEMBRO}
      WHERE ou.id = ${chave.id}::uuid AND ou.organizacao_id = ${chave.organizacaoId}::uuid`;
    const [linha] = LinhasDoMembro.parse(linhas);
    return linha === undefined ? null : deLinha(linha);
  }

  /** `SELECT ... FOR NO KEY UPDATE` no vínculo e a leitura; null se não existe nesta empresa. */
  async travar(tx: Tx, chave: ChaveDoMembro): Promise<DadosDoMembro | null> {
    const linhas = LinhasId.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT id FROM organizacao_usuarios
         WHERE id = ${chave.id}::uuid AND organizacao_id = ${chave.organizacaoId}::uuid FOR NO KEY UPDATE`,
    );
    if (linhas.length === 0) return null;
    return this.obter(tx, chave);
  }

  /** O vínculo do usuário nesta empresa, travado (convite); null se não há. */
  async travarDoUsuario(tx: Tx, chave: ChaveDoUsuarioNaEmpresa): Promise<DadosDoMembro | null> {
    const [linha] = LinhasId.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT id FROM organizacao_usuarios
         WHERE organizacao_id = ${chave.organizacaoId}::uuid AND usuario_id = ${chave.usuarioId}::uuid
         FOR NO KEY UPDATE`,
    );
    if (linha === undefined) return null;
    return this.obter(tx, { organizacaoId: chave.organizacaoId, id: linha.id });
  }

  /**
   * Trava, em ordem fixa (id), os vínculos `ativo` com papel `admin_empresa` da empresa (D32 (b)).
   * Toda ação que pode tirar um admin trava este conjunto ANTES do vínculo alvo: duas ações
   * simultâneas entram em fila sem deadlock e a contagem do último admin não corre.
   */
  async travarAdminsAtivos(tx: Tx, organizacaoId: string): Promise<void> {
    await tx.$queryRaw<unknown[]>`
      SELECT id FROM organizacao_usuarios
       WHERE organizacao_id = ${organizacaoId}::uuid AND status = 'ativo' AND papel = 'admin_empresa'
       ORDER BY id FOR NO KEY UPDATE`;
  }

  /**
   * Admins efetivos (vínculo ativo, `admin_empresa`, sem `equipe.gerenciar` negada e conta ativa:
   * conta desativada pela plataforma não entra) fora o vínculo dado.
   */
  async contarOutrosAdmins(tx: Tx, chave: ChaveDoMembro): Promise<number> {
    const [linha] = LinhasContagem.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT count(*)::int AS total
          FROM organizacao_usuarios ou
          JOIN usuarios u ON u.id = ou.usuario_id AND u.ativo
         WHERE ou.organizacao_id = ${chave.organizacaoId}::uuid AND ou.id <> ${chave.id}::uuid
           AND ou.status = 'ativo' AND ou.papel = 'admin_empresa'
           AND NOT ('equipe.gerenciar' = ANY (ou.permissoes_negadas))`,
    );
    return linha?.total ?? 0;
  }

  /**
   * E-mail dos convidados entre os vínculos dados (`equipe_emails_convidados`: o RLS de
   * `usuarios` esconde o convidado da empresa). Só da empresa do contexto. Vínculo → e-mail.
   */
  async emailsDosConvidados(tx: Tx, vinculos: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (vinculos.length === 0) return new Map();
    const linhas = LinhasEmailDoConvidado.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT vinculo_id, lower(email::text) AS email
          FROM equipe_emails_convidados(${[...vinculos]}::uuid[])`,
    );
    return new Map(linhas.map((linha) => [linha.vinculo_id, linha.email] as const));
  }

  /**
   * Trava a linha da empresa (`FOR NO KEY UPDATE`): os convites da mesma empresa entram em fila,
   * e a contagem do ritmo (D32 (l)) não corre com outro convite simultâneo.
   */
  async travarEmpresaParaConvite(tx: Tx, organizacaoId: string): Promise<void> {
    await tx.$queryRaw<unknown[]>`
      SELECT id FROM organizacoes WHERE id = ${organizacaoId}::uuid FOR NO KEY UPDATE`;
  }

  /** Convites e reenvios da empresa desde o instante dado (pela auditoria `equipe.*`). */
  async contarConvitesDaEmpresa(tx: Tx, consulta: ConsultaDeConvites): Promise<number> {
    const [linha] = LinhasContagem.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT count(*)::int AS total FROM auditoria_logs
         WHERE organizacao_id = ${consulta.organizacaoId}::uuid
           AND created_at >= ${consulta.desde}::timestamptz
           AND acao IN (${ACAO_CONVIDAR}, ${ACAO_REENVIAR})`,
    );
    return linha?.total ?? 0;
  }

  /** Último convite (ou reenvio) do vínculo e quantos reenvios saíram desde o instante dado. */
  async historicoDoConvite(tx: Tx, consulta: ConsultaDoVinculo): Promise<HistoricoDoConvite> {
    const [linha] = LinhasHistorico.parse(
      await tx.$queryRaw<unknown[]>`
        SELECT max(created_at) AS ultimo_em,
               (count(*) FILTER (WHERE acao = ${ACAO_REENVIAR} AND created_at >= ${consulta.desde}::timestamptz))::int AS reenvios
          FROM auditoria_logs
         WHERE organizacao_id = ${consulta.organizacaoId}::uuid
           AND entidade_tipo = 'organizacao_usuario' AND entidade_id = ${consulta.vinculoId}::uuid
           AND acao IN (${ACAO_CONVIDAR}, ${ACAO_REENVIAR})`,
    );
    return { ultimoEm: linha?.ultimo_em ?? null, reenviosNaJanela: linha?.reenvios ?? 0 };
  }

  /** Pela função `auth_usuario_por_email` (o RLS não mostra usuário sem vínculo com a empresa). */
  async usuarioPorEmail(tx: Tx, email: string): Promise<UsuarioDoEmail | null> {
    const [linha] = LinhasUsuario.parse(
      await tx.$queryRaw<unknown[]>`SELECT id, ativo FROM auth_usuario_por_email(${email}::citext)`,
    );
    return linha ?? null;
  }

  /**
   * Conta nova "zerada" com a senha inutilizável (`docs/02` §5.4). `false` se o e-mail já existe
   * (outro convite chegou antes): `ON CONFLICT DO NOTHING`, sem RETURNING (o RLS não deixa a
   * empresa ler o convidado).
   */
  async criarUsuarioConvidado(tx: Tx, novo: NovoUsuarioConvidado): Promise<boolean> {
    const { count } = await tx.usuario.createMany({
      data: [{ ...novo, senhaHash: SENHA_DO_CONVIDADO }],
      skipDuplicates: true,
    });
    return count === 1;
  }

  /** Vínculo `convidado` (o trigger só aceita assim). `false` se o par já existe (corrida). */
  async criarVinculo(tx: Tx, novo: NovoVinculo): Promise<boolean> {
    const { count } = await tx.organizacaoUsuario.createMany({
      data: [
        {
          ...novo,
          status: 'convidado',
          permissoesExtra: [...novo.permissoesExtra],
          permissoesNegadas: [...novo.permissoesNegadas],
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  /** Papel e permissões, subindo a `versao`. `false` se a versão mudou desde a leitura. */
  async alterarAcesso(tx: Tx, alteracao: AlteracaoDoAcesso): Promise<boolean> {
    const { id, organizacaoId, versao, acesso } = alteracao;
    const { count } = await tx.organizacaoUsuario.updateMany({
      where: { id, organizacaoId, versao },
      data: {
        papel: acesso.papel,
        permissoesExtra: [...acesso.permissoesExtra],
        permissoesNegadas: [...acesso.permissoesNegadas],
        versao: { increment: 1 },
      },
    });
    return count === 1;
  }

  /** `UPDATE ... WHERE status = :de AND versao = :lida`; `false` se a linha mudou. */
  async mudarStatus(tx: Tx, mudanca: MudancaDeStatusDoMembro): Promise<boolean> {
    const { id, organizacaoId, versao, de, para } = mudanca;
    const { count } = await tx.organizacaoUsuario.updateMany({
      where: { id, organizacaoId, versao, status: de },
      data: { status: para, versao: { increment: 1 } },
    });
    return count === 1;
  }
}
