import type { Permissao } from './catalogo.js';

/**
 * Catálogo dos módulos do plano (`docs/01` §4 e D33), na ordem do documento. Os códigos são os
 * mesmos de `modulos_do_catalogo()` no banco (CHECK de `plano_modulos.modulo` e de
 * `assinaturas_plataforma.modulos_extra`); o teste de integração compara as duas listas.
 */
export const MODULOS = Object.freeze([
  'nucleo',
  'contas_a_pagar',
  'contas_a_receber',
  'bancario',
  'fluxo_de_caixa',
  'dre',
  'grupos',
  'aprovacoes',
  'relatorios',
  'auditoria',
  'fiscal',
  'assinaturas',
  'cobranca',
] as const);

export type Modulo = (typeof MODULOS)[number];

/** Ativos em toda empresa, com ou sem assinatura (`docs/01` §4, "Sempre ativo"). */
export const MODULOS_SEMPRE_ATIVOS: readonly Modulo[] = Object.freeze([
  'nucleo',
  'contas_a_pagar',
  'contas_a_receber',
  'relatorios',
  'auditoria',
]);

/** Só da plataforma (`docs/01` §4): nunca ativo numa empresa, nem por plano nem por extra. */
export const MODULOS_DA_PLATAFORMA: readonly Modulo[] = Object.freeze(['assinaturas']);

const DE_TITULOS: readonly Permissao[] = Object.freeze([
  'titulos.ver',
  'titulos.criar',
  'titulos.editar',
  'titulos.cancelar',
  'titulos.confirmar_duplicidade',
  'baixas.registrar',
  'baixas.estornar',
  'recorrencias.gerenciar',
]);

/**
 * Permissões de cada módulo, pela coluna "Módulo" do `docs/02` §6.1. Uma permissão pode estar em
 * mais de um módulo e vale se **algum** deles estiver ativo: as de títulos estão em contas a pagar
 * e a receber ("pagar/receber"); `dashboard.ver` está em fluxo de caixa e em DRE ("fluxo / DRE").
 * `assinaturas` não tem permissão de empresa (só a plataforma).
 */
export const PERMISSOES_POR_MODULO: Readonly<Record<Modulo, readonly Permissao[]>> = Object.freeze({
  nucleo: Object.freeze([
    'organizacao.gerenciar',
    'equipe.gerenciar',
    'cadastros.gerenciar',
    'cadastros.ver',
  ] as const),
  contas_a_pagar: DE_TITULOS,
  contas_a_receber: DE_TITULOS,
  bancario: Object.freeze([
    'bancario.movimentar',
    'extratos.importar',
    'conciliacao.operar',
    'conciliacao.desfazer',
  ] as const),
  fluxo_de_caixa: Object.freeze(['fluxo.ver', 'dashboard.ver'] as const),
  dre: Object.freeze(['dre.ver', 'dashboard.ver'] as const),
  grupos: Object.freeze(['grupo.consolidado.ver', 'grupo.intragrupo.operar'] as const),
  aprovacoes: Object.freeze(['aprovacoes.configurar', 'titulos.aprovar'] as const),
  relatorios: Object.freeze(['relatorios.ver', 'relatorios.exportar'] as const),
  auditoria: Object.freeze(['auditoria.ver'] as const),
  fiscal: Object.freeze(['fiscal.registrar'] as const),
  assinaturas: Object.freeze([] as const),
  cobranca: Object.freeze(['cobrancas.gerenciar', 'cobrancas.emitir', 'integracoes.gerenciar'] as const),
});

const CONJUNTO_MODULOS: ReadonlySet<string> = new Set(MODULOS);
const CONJUNTO_SEMPRE_ATIVOS: ReadonlySet<Modulo> = new Set(MODULOS_SEMPRE_ATIVOS);
const CONJUNTO_DA_PLATAFORMA: ReadonlySet<Modulo> = new Set(MODULOS_DA_PLATAFORMA);

/** Texto que é um código de módulo do catálogo (lido de `plano_modulos` ou `modulos_extra`). */
export function ehModulo(valor: string): valor is Modulo {
  return CONJUNTO_MODULOS.has(valor);
}

export function ehSempreAtivo(modulo: Modulo): boolean {
  return CONJUNTO_SEMPRE_ATIVOS.has(modulo);
}

export function ehDaPlataforma(modulo: Modulo): boolean {
  return CONJUNTO_DA_PLATAFORMA.has(modulo);
}

/** Módulos em que a permissão está (inverso de `PERMISSOES_POR_MODULO`); ela vale se algum estiver ativo. */
export function modulosDaPermissao(permissao: Permissao): Modulo[] {
  return MODULOS.filter((modulo) => PERMISSOES_POR_MODULO[modulo].includes(permissao));
}

/**
 * Módulos que um plano inclui (S2.3): o catálogo menos os sempre ativos (toda empresa já tem) e
 * os só da plataforma (nunca numa empresa). Na ordem do catálogo.
 */
export const MODULOS_CONTRATAVEIS: readonly Modulo[] = Object.freeze(
  MODULOS.filter((modulo) => !CONJUNTO_SEMPRE_ATIVOS.has(modulo) && !CONJUNTO_DA_PLATAFORMA.has(modulo)),
);

const CONJUNTO_CONTRATAVEIS: ReadonlySet<string> = new Set(MODULOS_CONTRATAVEIS);

/** Texto que é um módulo contratável (lido de `plano_modulos`). */
export function ehContratavel(valor: string): valor is Modulo {
  return CONJUNTO_CONTRATAVEIS.has(valor);
}

/** Sem repetição e na ordem do catálogo: ordem diferente não é outro conjunto. */
export function naOrdemDoCatalogo(modulos: Iterable<Modulo>): Modulo[] {
  const escolhidos: ReadonlySet<Modulo> = new Set(modulos);
  return MODULOS.filter((modulo) => escolhidos.has(modulo));
}
