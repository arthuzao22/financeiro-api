import type { Request } from 'express';
import type { Origem } from '../../domain/estados/tipos.js';
import type { Ator, DadosAtor } from '../../domain/permissoes/ator.js';
import type { AdminDaPlataforma } from './leitor-de-admin.js';

/**
 * Quem fez a requisição, no mínimo que a infraestrutura transversal (idempotência) precisa.
 * Quem preenche é o módulo de identidade (S1: `autenticar` + `contextoOrg`); a sessão e o `Ator`
 * completos chegam junto e satisfazem esta forma.
 */
export interface Solicitante {
  readonly usuarioId: string;
  /** Empresa ativa da sessão (null antes de escolher uma ou nas rotas sem empresa). */
  readonly organizacaoId: string | null;
  /**
   * De onde veio a ação, para a máquina de estados. O `contextoOrg`/`contextoGrupo` fixa
   * `'painel'`: a rota nunca escolhe a origem (observação da S0.8). Ausente nas rotas de
   * identidade (sem contexto de empresa). Leia com `origemDa(req)`.
   */
  readonly origem?: Origem;
}

/** Sessão web válida (cookie `sid`), preenchida pelo `autenticar` (S1.3). */
export interface SessaoAutenticada {
  readonly id: string;
  readonly usuarioId: string;
  /** Empresa ativa, com vínculo ativo conferido pelo `autenticar`; null antes de escolher uma. */
  readonly organizacaoAtivaId: string | null;
}

/**
 * O que o `autenticar` obtém do validador: a sessão e, na mesma transação que conferiu o vínculo,
 * os dados do vínculo ativo na empresa ativa (papel, extras, negadas e o vínculo com o grupo da
 * empresa, se houver). `vinculo` é null só quando a sessão não tem empresa ativa.
 */
export interface SessaoValidada {
  readonly sessao: SessaoAutenticada;
  readonly vinculo: DadosAtor | null;
}

// Campos que os middlewares acrescentam à requisição do Express.
declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
    /** Preenchido pelo `autenticar` (S1.3); ausente em rota pública. */
    solicitante?: Solicitante;
    /** Preenchida pelo `autenticar` (S1.3); ausente em rota pública. */
    sessao?: SessaoAutenticada;
    /**
     * Vínculo ativo na empresa ativa, lido pelo `autenticar` na conferência da sessão (S1.5).
     * Uso exclusivo do `contextoOrg`/`contextoGrupo`, que montam o `Ator` sem nova consulta.
     */
    vinculoDaSessao?: DadosAtor | null;
    /** Preenchido pelo `contextoOrg` ou `contextoGrupo` (S1.5). Leia com `atorDa(req)`. */
    ator?: Ator;
    /** Preenchido só pelo `contextoGrupo` (leitura consolidada, S9). Leia com `grupoDa(req)`. */
    grupoId?: string;
    /** Preenchido só pelo `exigirAdminPlataforma` (rotas /plataforma, S2.3). Leia com `adminDa(req)`. */
    admin?: AdminDaPlataforma;
  }
}

/** Parâmetros de rota (`:id`...): o Express sempre os entrega como texto. */
export type ParametrosDeRota = Record<string, string>;

/**
 * Requisição tipada pelo corpo e pelos parâmetros de rota. O tipo só descreve: quem garante o
 * formato em tempo de execução é o `ValidadorEntrada` da ação (`comCorpo`).
 */
export type Requisicao<Corpo = unknown, Params extends ParametrosDeRota = ParametrosDeRota> = Request<
  Params,
  unknown,
  Corpo
>;
