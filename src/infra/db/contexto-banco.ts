/**
 * Valores que o RLS lê pelas funções `app_*()` da migration 01 (docs/02 §5).
 * Cada um vira um `set_config(..., true)`: vale só dentro da transação e morre no COMMIT.
 */
export interface ContextoBanco {
  /** `app.org_id` → `app_org()`: a empresa ativa. */
  readonly organizacaoId: string | null;
  /** `app.usuario_id` → `app_usuario()`. */
  readonly usuarioId: string | null;
  /** `app.sistema` → `app_sistema()`: só o worker (outbox, jobs, provedores). */
  readonly sistema: boolean;
  /** `app.admin` → `app_admin()`: admin da plataforma, só pelas rotas /plataforma. */
  readonly admin?: boolean;
  /** `app.grupo_id` → `app_grupo()`: grupo econômico (`comGrupo` e `comIntragrupo`, S9). */
  readonly grupoId?: string | null;
  /** `app.org_contraparte` → `app_org_contraparte()`: a outra ponta do intragrupo (S9). */
  readonly contraparteId?: string | null;
  /** `app.somente_leitura` → `app_somente_leitura()`: as políticas de escrita recusam tudo. */
  readonly somenteLeitura?: boolean;
}

/** O que `comTenant` precisa do ator. A classe `Ator` (S1) satisfaz esta forma. */
export interface AtorNoBanco {
  readonly organizacaoId: string;
  readonly usuarioId: string;
}

/** O que `comAdmin` precisa do admin da plataforma. */
export interface AdminNoBanco {
  readonly usuarioId: string;
}
