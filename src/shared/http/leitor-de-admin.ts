/**
 * O admin da plataforma de uma requisição /plataforma, na forma que o `banco.comAdmin` pede
 * (`AdminNoBanco`). Preenchido pelo `exigirAdminPlataforma`; leia com `adminDa(req)`.
 */
export interface AdminDaPlataforma {
  readonly usuarioId: string;
}

/**
 * Quem confere, a cada requisição, se o usuário da sessão é admin da plataforma ativo
 * (`usuarios.admin_plataforma AND ativo`). Sem cache e sem guardar na sessão: tirar o papel ou
 * desativar a conta vale na requisição seguinte. O módulo auth implementa (repositório de usuários).
 */
export interface LeitorDeAdmin {
  ehAdminAtivo(usuarioId: string): Promise<boolean>;
}
