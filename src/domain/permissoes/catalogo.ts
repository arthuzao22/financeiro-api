/**
 * Catálogo fixo de permissões e papéis (`docs/02` §6.1). Os textos são os mesmos gravados em
 * `organizacao_usuarios` e `grupo_usuarios` (papel, permissoes_extra, permissoes_negadas).
 */

/** Permissões que valem dentro de uma empresa (vínculo `organizacao_usuarios`). */
export const PERMISSOES_DA_EMPRESA = Object.freeze([
  'organizacao.gerenciar',
  'equipe.gerenciar',
  'cadastros.gerenciar',
  'cadastros.ver',
  'titulos.ver',
  'titulos.criar',
  'titulos.editar',
  'titulos.cancelar',
  'titulos.confirmar_duplicidade',
  'baixas.registrar',
  'baixas.estornar',
  'recorrencias.gerenciar',
  'bancario.movimentar',
  'extratos.importar',
  'conciliacao.operar',
  'conciliacao.desfazer',
  'aprovacoes.configurar',
  'titulos.aprovar',
  'fluxo.ver',
  'dre.ver',
  'dashboard.ver',
  'relatorios.ver',
  'relatorios.exportar',
  'auditoria.ver',
  'fiscal.registrar',
  'cobrancas.gerenciar',
  'cobrancas.emitir',
  'integracoes.gerenciar',
] as const);

/** Permissões que só o vínculo com o grupo econômico (`grupo_usuarios`) concede. */
export const PERMISSOES_DO_GRUPO = Object.freeze([
  'grupo.consolidado.ver',
  'grupo.intragrupo.operar',
] as const);

export const PERMISSOES = Object.freeze([...PERMISSOES_DA_EMPRESA, ...PERMISSOES_DO_GRUPO] as const);

export type PermissaoDaEmpresa = (typeof PERMISSOES_DA_EMPRESA)[number];
export type PermissaoDoGrupo = (typeof PERMISSOES_DO_GRUPO)[number];
export type Permissao = (typeof PERMISSOES)[number];

/** Papéis do vínculo com a empresa (CHECK `organizacao_usuarios_papel_ck`). */
export const PAPEIS = Object.freeze([
  'admin_empresa',
  'financeiro',
  'aprovador',
  'operador',
  'leitura',
] as const);
export type Papel = (typeof PAPEIS)[number];

/** Papéis do vínculo com o grupo econômico (CHECK `grupo_usuarios_papel_ck`). */
export const PAPEIS_DO_GRUPO = Object.freeze(['gestor_grupo'] as const);
export type PapelDoGrupo = (typeof PAPEIS_DO_GRUPO)[number];

/** Lista de permissões de empresa congelada (não muda em tempo de execução). */
function congelar(permissoes: PermissaoDaEmpresa[]): readonly PermissaoDaEmpresa[] {
  return Object.freeze(permissoes);
}

const LEITURA_GERENCIAL: readonly PermissaoDaEmpresa[] = Object.freeze([
  'fluxo.ver',
  'dre.ver',
  'dashboard.ver',
  'relatorios.ver',
  'relatorios.exportar',
]);

const DO_FINANCEIRO: readonly PermissaoDaEmpresa[] = Object.freeze([
  'cadastros.gerenciar',
  'cadastros.ver',
  'titulos.ver',
  'titulos.criar',
  'titulos.editar',
  'titulos.cancelar',
  'titulos.confirmar_duplicidade',
  'baixas.registrar',
  'baixas.estornar',
  'recorrencias.gerenciar',
  'bancario.movimentar',
  'extratos.importar',
  'conciliacao.operar',
  'conciliacao.desfazer',
  ...LEITURA_GERENCIAL,
  'fiscal.registrar',
  'cobrancas.gerenciar',
  'cobrancas.emitir',
]);

/** Permissões de partida de cada papel da empresa, linha a linha do `docs/02` §6.1. */
export const PERMISSOES_POR_PAPEL: Readonly<Record<Papel, readonly PermissaoDaEmpresa[]>> = Object.freeze({
  admin_empresa: PERMISSOES_DA_EMPRESA,
  financeiro: DO_FINANCEIRO,
  aprovador: congelar(['cadastros.ver', 'titulos.ver', 'titulos.aprovar', ...LEITURA_GERENCIAL]),
  operador: congelar(['cadastros.ver', 'titulos.ver', 'titulos.criar', 'titulos.editar']),
  leitura: congelar(['cadastros.ver', 'titulos.ver', ...LEITURA_GERENCIAL, 'auditoria.ver']),
});

/**
 * Permissões de partida de cada papel do grupo. `grupo.intragrupo.operar` ainda exige
 * `bancario.movimentar` nas duas empresas: quem confere é o service da operação intragrupo.
 */
export const PERMISSOES_POR_PAPEL_DO_GRUPO: Readonly<Record<PapelDoGrupo, readonly PermissaoDoGrupo[]>> =
  Object.freeze({ gestor_grupo: PERMISSOES_DO_GRUPO });

const CONJUNTO_PERMISSOES: ReadonlySet<string> = new Set(PERMISSOES);
const CONJUNTO_DA_EMPRESA: ReadonlySet<string> = new Set(PERMISSOES_DA_EMPRESA);
const CONJUNTO_DO_GRUPO: ReadonlySet<string> = new Set(PERMISSOES_DO_GRUPO);
const CONJUNTO_PAPEIS: ReadonlySet<string> = new Set(PAPEIS);
const CONJUNTO_PAPEIS_DO_GRUPO: ReadonlySet<string> = new Set(PAPEIS_DO_GRUPO);

/** Texto que é uma permissão do catálogo (de empresa ou de grupo). */
export function ehPermissao(valor: string): valor is Permissao {
  return CONJUNTO_PERMISSOES.has(valor);
}

/** Texto que é uma permissão de empresa (as únicas aceitas em `organizacao_usuarios`). */
export function ehPermissaoDaEmpresa(valor: string): valor is PermissaoDaEmpresa {
  return CONJUNTO_DA_EMPRESA.has(valor);
}

/** Texto que é uma permissão de grupo (as únicas aceitas em `grupo_usuarios`). */
export function ehPermissaoDoGrupo(valor: string): valor is PermissaoDoGrupo {
  return CONJUNTO_DO_GRUPO.has(valor);
}

/** Texto lido de `organizacao_usuarios.papel`. */
export function ehPapel(valor: string): valor is Papel {
  return CONJUNTO_PAPEIS.has(valor);
}

/** Texto lido de `grupo_usuarios.papel`. */
export function ehPapelDoGrupo(valor: string): valor is PapelDoGrupo {
  return CONJUNTO_PAPEIS_DO_GRUPO.has(valor);
}

/**
 * Extras e negadas lidas do vínculo com a empresa. Texto fora do catálogo, ou permissão de grupo,
 * é descartado: nunca concede nada (falha fechada).
 */
export function permissoesDaEmpresa(textos: readonly string[]): PermissaoDaEmpresa[] {
  return textos.filter(ehPermissaoDaEmpresa);
}

/** Extras e negadas lidas do vínculo com o grupo; o que não é permissão de grupo é descartado. */
export function permissoesDoGrupo(textos: readonly string[]): PermissaoDoGrupo[] {
  return textos.filter(ehPermissaoDoGrupo);
}
