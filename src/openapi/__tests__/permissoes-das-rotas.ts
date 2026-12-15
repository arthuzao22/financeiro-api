import type { Express } from 'express';
import { ehPermissaoDoGrupo } from '../../domain/permissoes/catalogo.js';
import { ehSempreAtivo, type Modulo } from '../../domain/permissoes/modulos.js';
import {
  ORDEM_DOS_PAPEIS,
  type PapelDoMiddleware,
  exigeAdminPlataforma,
  exigeSegundoFator,
  moduloExigidoPor,
  papelDoMiddleware,
  permissaoExigidaPor,
} from '../../middlewares/permissao-da-rota.js';
import type { RotaDocumentada } from '../../shared/http/documentacao.js';
import { rotasComCadeia } from './rotas-do-express.js';

/** O que o `contextoGrupo` registra como permissão: é a marca dele na cadeia. */
const PERMISSAO_DO_CONTEXTO_GRUPO = 'grupo.consolidado.ver';

/** Ordem obrigatória dos papéis na cadeia (a da produção); o handler (sem papel) vem por último. */
const ORDEM: readonly PapelDoMiddleware[] = ORDEM_DOS_PAPEIS;

function chave(metodo: string, caminho: string): string {
  return `${metodo.toUpperCase()} ${caminho}`;
}

function problemaDePermissao(rota: RotaDocumentada, exigidas: readonly string[]): string | null {
  if (rota.permissao === undefined) {
    return exigidas.length === 0 ? null : `confere ${exigidas.join(', ')} sem declarar permissao`;
  }
  if (rota.permissao === PERMISSAO_DO_CONTEXTO_GRUPO) {
    return exigidas.includes(PERMISSAO_DO_CONTEXTO_GRUPO) ? null : 'permissão de grupo sem contextoGrupo';
  }
  if (ehPermissaoDoGrupo(rota.permissao)) return `${rota.permissao} sem conferência definida (S9)`;
  return exigidas.includes(rota.permissao) ? null : `falta exigir('${rota.permissao}') na cadeia`;
}

/**
 * S2.2: rota com `modulo` fora dos sempre ativos → a cadeia confere esse módulo (`exigirModulo` ou,
 * para `grupos`, o `contextoGrupo`) e nenhum outro; sem `modulo` ou com módulo sempre ativo → a
 * cadeia não confere módulo (o `exigirModulo` nunca recusaria e o contrato não teria o 403).
 */
function problemaDeModulo(rota: RotaDocumentada, exigidos: readonly Modulo[]): string | null {
  const declarado = rota.modulo;
  if (declarado === undefined || ehSempreAtivo(declarado)) {
    if (exigidos.length === 0) return null;
    return `confere o módulo ${exigidos.join(', ')} sem declarar modulo fora dos sempre ativos`;
  }
  if (!exigidos.includes(declarado)) return `falta exigirModulo('${declarado}') na cadeia`;
  const outros = exigidos.filter((modulo) => modulo !== declarado);
  return outros.length === 0 ? null : `confere também o módulo ${outros.join(', ')}`;
}

/**
 * S2.3: rota `acesso: 'admin_plataforma'` (vira `x-somente-admin-plataforma`) → o
 * `exigirAdminPlataforma` na cadeia, sem `permissao` de empresa e sem `modulo` (o admin não tem
 * empresa ativa nem plano). Rota de outro acesso → nenhum `exigirAdminPlataforma` na cadeia.
 */
function problemaDeAdmin(rota: RotaDocumentada, cadeia: readonly unknown[]): string | null {
  const temAdmin = cadeia.some((manipulador) => exigeAdminPlataforma(manipulador));
  if (rota.acesso !== 'admin_plataforma') {
    return temAdmin ? `exigirAdminPlataforma na cadeia de rota ${rota.acesso}` : null;
  }
  if (!temAdmin) return 'admin_plataforma sem exigirAdminPlataforma na cadeia';
  const problema2fa = problemaDoSegundoFator(cadeia);
  if (problema2fa !== null) return problema2fa;
  if (rota.permissao !== undefined) return `admin_plataforma com permissao ${rota.permissao}`;
  return rota.modulo === undefined ? null : `admin_plataforma com modulo ${rota.modulo}`;
}

/** S2.4a (D36): o `exigirSegundoFator` vem logo depois do `exigirAdminPlataforma`. */
function problemaDoSegundoFator(cadeia: readonly unknown[]): string | null {
  const admin = cadeia.findIndex((manipulador) => exigeAdminPlataforma(manipulador));
  if (exigeSegundoFator(cadeia[admin + 1])) return null;
  return 'admin_plataforma sem exigirSegundoFator logo depois do exigirAdminPlataforma';
}

/** Papéis na ordem `contexto → modulo → exigir → idempotencia`, e nenhum depois do handler. */
function problemaDeOrdem(cadeia: readonly unknown[]): string | null {
  const papeis = cadeia.map((manipulador) => papelDoMiddleware(manipulador));
  if (papeis.at(-1) !== undefined) return `a cadeia termina em ${String(papeis.at(-1))}, não no handler`;
  const posicoes = papeis.flatMap((papel) => (papel === undefined ? [] : [ORDEM.indexOf(papel)]));
  const fora = posicoes.findIndex((posicao, i) => i > 0 && posicao < (posicoes[i - 1] ?? 0));
  if (fora === -1) return null;
  return `ordem errada: ${papeis.filter((papel) => papel !== undefined).join(' → ')}`;
}

function problemaDaRota(rota: RotaDocumentada, cadeia: readonly unknown[]): string | null {
  const exigidas = cadeia.flatMap((manipulador) => permissaoExigidaPor(manipulador) ?? []);
  const modulos = cadeia.flatMap((manipulador) => moduloExigidoPor(manipulador) ?? []);
  const problema =
    problemaDeAdmin(rota, cadeia) ??
    problemaDePermissao(rota, exigidas) ??
    problemaDeModulo(rota, modulos) ??
    problemaDeOrdem(cadeia);
  return problema === null ? null : `${rota.operacao} (${rota.permissao ?? 'sem permissao'}): ${problema}`;
}

/**
 * Confronta o `permissao` de cada rota documentada com a cadeia que o Express monta para ela
 * (S1.5): permissão de empresa → um `exigir` com a mesma permissão; `grupo.consolidado.ver` →
 * `contextoGrupo`; outra permissão de grupo → violação até a S9 definir a conferência; sem
 * permissão → nenhum middleware que confere permissão. Módulo fora dos sempre ativos → a
 * conferência do mesmo módulo na cadeia (S2.2). `admin_plataforma` → `exigirAdminPlataforma`, sem
 * permissão nem módulo (S2.3). Em toda rota, a ordem
 * `contexto → modulo → exigir → idempotencia → handler`. Devolve as violações. Rota documentada que o
 * Express não tem é problema do outro teste do contrato (fica de fora).
 */
export function violacoesDePermissao(
  app: Express,
  rotas: readonly RotaDocumentada[],
  prefixo: string,
): string[] {
  const cadeias = new Map(
    rotasComCadeia(app).map((rota) => [chave(rota.metodo, rota.caminho), rota.cadeia] as const),
  );
  return rotas.flatMap((rota) => {
    const cadeia = cadeias.get(chave(rota.metodo, `${prefixo}${rota.caminho}`));
    if (cadeia === undefined) return [];
    const problema = problemaDaRota(rota, cadeia);
    return problema === null ? [] : [problema];
  });
}
