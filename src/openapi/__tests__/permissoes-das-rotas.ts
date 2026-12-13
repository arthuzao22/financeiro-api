import type { Express } from 'express';
import { ehPermissaoDoGrupo } from '../../domain/permissoes/catalogo.js';
import {
  type PapelDoMiddleware,
  papelDoMiddleware,
  permissaoExigidaPor,
} from '../../middlewares/permissao-da-rota.js';
import type { RotaDocumentada } from '../../shared/http/documentacao.js';
import { rotasComCadeia } from './rotas-do-express.js';

/** O que o `contextoGrupo` registra como permissão: é a marca dele na cadeia. */
const PERMISSAO_DO_CONTEXTO_GRUPO = 'grupo.consolidado.ver';

/** Ordem obrigatória dos papéis na cadeia; o handler (sem papel) vem por último. */
const ORDEM: readonly PapelDoMiddleware[] = ['contexto', 'exigir', 'idempotencia'];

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

/** Papéis na ordem `contexto → exigir → idempotencia`, e nenhum depois do handler. */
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
  const problema = problemaDePermissao(rota, exigidas) ?? problemaDeOrdem(cadeia);
  return problema === null ? null : `${rota.operacao} (${rota.permissao ?? 'sem permissao'}): ${problema}`;
}

/**
 * Confronta o `permissao` de cada rota documentada com a cadeia que o Express monta para ela
 * (S1.5): permissão de empresa → um `exigir` com a mesma permissão; `grupo.consolidado.ver` →
 * `contextoGrupo`; outra permissão de grupo → violação até a S9 definir a conferência; sem
 * permissão → nenhum middleware que confere permissão. Em toda rota, a ordem
 * `contexto → exigir → idempotencia → handler`. Devolve as violações. Rota documentada que o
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
