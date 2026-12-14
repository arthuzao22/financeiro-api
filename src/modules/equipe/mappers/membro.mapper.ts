import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel, PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import type { DadosDoMembro, StatusDoMembro } from '../repositories/equipe.repository.js';

/** Ações que o painel mostra para o vínculo. */
export const ACOES_DO_MEMBRO = ['alterar', 'suspender', 'reativar'] as const;
export type AcaoDoMembro = (typeof ACOES_DO_MEMBRO)[number];

/**
 * Ações por estado: o convidado não é suspenso nem reativado (só o próprio convidado sai de
 * `convidado`, trigger `organizacao_usuarios_proteger`); o suspenso volta por reativar.
 */
const ACOES_POR_STATUS: Readonly<Record<StatusDoMembro, readonly AcaoDoMembro[]>> = {
  convidado: ['alterar'],
  ativo: ['alterar', 'suspender'],
  suspenso: ['alterar', 'reativar'],
};

/** Um vínculo da equipe no painel. */
export interface MembroDto {
  /** Id do vínculo (`organizacao_usuarios.id`): é o `:id` das rotas da equipe. */
  readonly id: string;
  /**
   * null enquanto `convidado`: o UUIDv7 da conta revela quando ela foi criada (se o e-mail já
   * tinha conta na plataforma). Aparece depois do aceite.
   */
  readonly usuarioId: string | null;
  readonly nome: string | null;
  readonly email: string | null;
  readonly papel: Papel;
  readonly status: StatusDoMembro;
  readonly permissoesExtra: readonly PermissaoDaEmpresa[];
  readonly permissoesNegadas: readonly PermissaoDaEmpresa[];
  readonly versao: number;
  readonly criadoEm: string;
  /** Nenhuma no próprio vínculo (D32 (c)). Não considera a regra do último admin (422 na ação). */
  readonly acoesPermitidas: readonly AcaoDoMembro[];
}

/** Campo a campo, nunca a linha do banco. Todas as rotas da equipe exigem `equipe.gerenciar`. */
export class MembroMapper {
  paraDto(dados: DadosDoMembro, ator: Ator): MembroDto {
    const proprio = dados.usuarioId === ator.usuarioId;
    return {
      id: dados.id,
      usuarioId: dados.status === 'convidado' ? null : dados.usuarioId,
      nome: dados.nome,
      email: dados.email,
      papel: dados.papel,
      status: dados.status,
      permissoesExtra: dados.permissoesExtra,
      permissoesNegadas: dados.permissoesNegadas,
      versao: dados.versao,
      criadoEm: dados.criadoEm.toISOString(),
      acoesPermitidas: proprio ? [] : ACOES_POR_STATUS[dados.status],
    };
  }
}
