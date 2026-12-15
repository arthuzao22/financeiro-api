import type { AtorDoTenant } from '../../domain/permissoes/ator.js';
import type { ModulosAtivos } from '../../domain/permissoes/modulos-ativos.js';

/**
 * Quem lê, a cada requisição, os módulos ativos da empresa (RN-23: a assinatura vigente que a
 * cobre, do grupo ou a própria). Sem cache: desligar um módulo vale na requisição seguinte. O
 * `ModulosDaEmpresaService` (módulo organizacoes) implementa; o `contextoOrg` e o /auth/me usam.
 */
export interface LeitorDeModulos {
  ativosDa(ator: AtorDoTenant): Promise<ModulosAtivos>;
}
