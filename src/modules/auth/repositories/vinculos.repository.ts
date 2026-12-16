import { z } from 'zod';
import {
  ehPapel,
  ehPapelDoGrupo,
  permissoesDaEmpresa,
  permissoesDoGrupo,
  type Papel,
  type PapelDoGrupo,
  type PermissaoDaEmpresa,
  type PermissaoDoGrupo,
} from '../../../domain/permissoes/catalogo.js';
import type { Tx } from '../../../infra/db/banco.js';

/** Vínculo ativo com uma empresa ativa (`organizacao_usuarios` + `organizacoes`). */
export interface VinculoDeEmpresa {
  readonly organizacaoId: string;
  readonly nome: string;
  readonly grupoId: string | null;
  readonly papel: Papel;
  readonly permissoesExtra: readonly PermissaoDaEmpresa[];
  readonly permissoesNegadas: readonly PermissaoDaEmpresa[];
}

/** Vínculo ativo com um grupo ativo (`grupo_usuarios` + `grupos_economicos`). */
export interface VinculoDeGrupo {
  readonly grupoId: string;
  readonly nome: string;
  readonly papel: PapelDoGrupo;
  readonly permissoesExtra: readonly PermissaoDoGrupo[];
  readonly permissoesNegadas: readonly PermissaoDoGrupo[];
}

/** Status de um autocadastro em análise (`organizacoes.status`), como o /auth/me mostra. */
export const STATUS_DO_CADASTRO = ['pendente', 'rejeitada'] as const;
export type StatusDoCadastro = (typeof STATUS_DO_CADASTRO)[number];

/** Empresa de autocadastro (origem `auto`) ainda não liberada, com vínculo do usuário (S2.5). */
export interface CadastroEmAnalise {
  readonly organizacaoId: string;
  readonly nomeFantasia: string;
  readonly status: StatusDoCadastro;
}

export interface ChaveVinculo {
  readonly usuarioId: string;
  readonly organizacaoId: string;
}

export interface ChaveVinculoDeGrupo {
  readonly usuarioId: string;
  readonly grupoId: string;
}

interface LinhaDeEmpresa {
  organizacaoId: string;
  papel: string;
  permissoesExtra: string[];
  permissoesNegadas: string[];
  organizacao: { nomeFantasia: string; grupoId: string | null };
}

interface LinhaDeGrupo {
  grupoId: string;
  papel: string;
  permissoesExtra: string[];
  permissoesNegadas: string[];
  grupo: { nome: string };
}

const LinhaId = z.object({ id: z.uuid() });

const LinhaDeCadastro = z.object({
  organizacaoId: z.uuid(),
  organizacao: z.object({ nomeFantasia: z.string(), status: z.enum(STATUS_DO_CADASTRO) }),
});

const ATIVO_EM_EMPRESA_ATIVA = { status: 'ativo', organizacao: { status: 'ativa' } } as const;
const ATIVO_EM_GRUPO_ATIVO = { status: 'ativo', grupo: { status: 'ativo' } } as const;

const CAMPOS_DE_EMPRESA = {
  organizacaoId: true,
  papel: true,
  permissoesExtra: true,
  permissoesNegadas: true,
  organizacao: { select: { nomeFantasia: true, grupoId: true } },
} as const;

const CAMPOS_DE_GRUPO = {
  grupoId: true,
  papel: true,
  permissoesExtra: true,
  permissoesNegadas: true,
  grupo: { select: { nome: true } },
} as const;

/**
 * Vínculos do próprio usuário, em `comUsuario` (o RLS mostra só os dele). Convites pendentes e
 * vínculos suspensos ficam de fora; papel fora do catálogo é descartado e permissões
 * desconhecidas, ignoradas (falha fechada).
 */
export class VinculosRepository {
  async listarDeEmpresa(tx: Tx, usuarioId: string): Promise<VinculoDeEmpresa[]> {
    const linhas = await tx.organizacaoUsuario.findMany({
      where: { usuarioId, ...ATIVO_EM_EMPRESA_ATIVA },
      select: CAMPOS_DE_EMPRESA,
      orderBy: { createdAt: 'asc' },
    });
    return linhas.flatMap((linha) => this.deEmpresa(linha));
  }

  /**
   * O vínculo ativo do usuário na empresa, com papel e permissões (`autenticar` e troca de
   * empresa, S1.5).
   * null sem vínculo ativo, com a empresa fora de `ativa` ou com papel fora do catálogo.
   */
  async obterAtivo(tx: Tx, chave: ChaveVinculo): Promise<VinculoDeEmpresa | null> {
    const linha = await tx.organizacaoUsuario.findFirst({
      where: { ...chave, ...ATIVO_EM_EMPRESA_ATIVA },
      select: CAMPOS_DE_EMPRESA,
    });
    return linha === null ? null : (this.deEmpresa(linha)[0] ?? null);
  }

  /** O vínculo ativo do usuário com o grupo (ativo) da empresa ativa; null sem ele. */
  async obterDeGrupo(tx: Tx, chave: ChaveVinculoDeGrupo): Promise<VinculoDeGrupo | null> {
    const linha = await tx.grupoUsuario.findFirst({
      where: { ...chave, ...ATIVO_EM_GRUPO_ATIVO },
      select: CAMPOS_DE_GRUPO,
    });
    return linha === null ? null : (this.deGrupo(linha)[0] ?? null);
  }

  async listarDeGrupo(tx: Tx, usuarioId: string): Promise<VinculoDeGrupo[]> {
    const linhas = await tx.grupoUsuario.findMany({
      where: { usuarioId, ...ATIVO_EM_GRUPO_ATIVO },
      select: CAMPOS_DE_GRUPO,
      orderBy: { createdAt: 'asc' },
    });
    return linhas.flatMap((linha) => this.deGrupo(linha));
  }

  /**
   * Aceite: o vínculo `convidado` passa a `ativo`, em `comTenant` da empresa do convite com o
   * próprio convidado no contexto (o trigger só deixa ele). Só em empresa `ativa`. Devolve o id
   * do vínculo; null se não havia convite pendente (aceito, suspenso) ou a empresa não está ativa.
   */
  async aceitarConvite(tx: Tx, chave: ChaveVinculo): Promise<string | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      UPDATE organizacao_usuarios SET status = 'ativo', versao = versao + 1, updated_at = now()
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND usuario_id = ${chave.usuarioId}::uuid
         AND status = 'convidado'
         AND EXISTS (SELECT 1 FROM organizacoes o
                      WHERE o.id = organizacao_usuarios.organizacao_id AND o.status = 'ativa')
      RETURNING id`;
    if (linhas.length === 0) return null;
    return LinhaId.parse(linhas[0]).id;
  }

  /**
   * Nome da empresa do convite ainda pendente (vínculo `convidado` em empresa `ativa`), lido em
   * `comUsuario` pelo próprio convidado (o worker, antes de emitir o link, S1.7). null se o
   * convite já foi aceito, suspenso ou a empresa não está ativa: nada a enviar.
   */
  async obterConvitePendente(tx: Tx, chave: ChaveVinculo): Promise<string | null> {
    const linha = await tx.organizacaoUsuario.findFirst({
      where: { ...chave, status: 'convidado', organizacao: { status: 'ativa' } },
      select: { organizacao: { select: { nomeFantasia: true } } },
    });
    return linha?.organizacao.nomeFantasia ?? null;
  }

  /**
   * Autocadastros do usuário ainda em análise (`pendente`) ou recusados (`rejeitada`), mais
   * recentes primeiro (S2.5, /auth/me). Lido em `comUsuario`: o RLS mostra os vínculos dele e as
   * empresas desses vínculos; o vínculo pode estar em qualquer status.
   */
  async listarCadastrosEmAnalise(tx: Tx, usuarioId: string): Promise<CadastroEmAnalise[]> {
    const linhas = await tx.organizacaoUsuario.findMany({
      where: { usuarioId, organizacao: { origemCadastro: 'auto', status: { in: [...STATUS_DO_CADASTRO] } } },
      select: { organizacaoId: true, organizacao: { select: { nomeFantasia: true, status: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return linhas.map((linha) => {
      const { organizacaoId, organizacao } = LinhaDeCadastro.parse(linha);
      return { organizacaoId, nomeFantasia: organizacao.nomeFantasia, status: organizacao.status };
    });
  }

  /** O autocadastro `pendente` mais recente do usuário (S2.5: verificação e confirmação); null sem ele. */
  async obterCadastroPendente(tx: Tx, usuarioId: string): Promise<CadastroEmAnalise | null> {
    const cadastros = await this.listarCadastrosEmAnalise(tx, usuarioId);
    return cadastros.find((cadastro) => cadastro.status === 'pendente') ?? null;
  }

  private deEmpresa(linha: LinhaDeEmpresa): VinculoDeEmpresa[] {
    if (!ehPapel(linha.papel)) return [];
    return [
      {
        organizacaoId: linha.organizacaoId,
        nome: linha.organizacao.nomeFantasia,
        grupoId: linha.organizacao.grupoId,
        papel: linha.papel,
        permissoesExtra: permissoesDaEmpresa(linha.permissoesExtra),
        permissoesNegadas: permissoesDaEmpresa(linha.permissoesNegadas),
      },
    ];
  }

  private deGrupo(linha: LinhaDeGrupo): VinculoDeGrupo[] {
    if (!ehPapelDoGrupo(linha.papel)) return [];
    return [
      {
        grupoId: linha.grupoId,
        nome: linha.grupo.nome,
        papel: linha.papel,
        permissoesExtra: permissoesDoGrupo(linha.permissoesExtra),
        permissoesNegadas: permissoesDoGrupo(linha.permissoesNegadas),
      },
    ];
  }
}
