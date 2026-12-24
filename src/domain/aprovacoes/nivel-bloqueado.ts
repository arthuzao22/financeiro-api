import { CasamentoDeVagas } from './casamento-de-vagas.js';
import type { Nivel } from './nivel.js';
import { aprovacoesNoNivel, type SolicitacaoEmDecisao } from './solicitacao-em-decisao.js';

export interface NivelComElegiveis {
  readonly nivel: Nivel;
  /** Quem pode aprovar o nível hoje: vínculo ativo e `titulos.aprovar`, resolvidos pelo service. */
  readonly elegiveis: readonly string[];
}

export interface SituacaoDosNiveis extends Pick<
  SolicitacaoEmDecisao,
  'editoresSensiveisIds' | 'solicitantesIds' | 'decisoes'
> {
  /** `null` ao conferir a regra em si (D61 g): ainda não há título, e ninguém está impedido. */
  readonly criadorId: string | null;
  /** Todos os níveis do retrato, em ordem crescente. */
  readonly niveis: readonly NivelComElegiveis[];
}

/**
 * O menor nível k em que as aprovações que faltam até k não podem ser cumpridas JUNTAS por pessoas
 * distintas (RN-08), ou `null` se a alçada ainda pode ser concluída. Fora: criador, editores
 * sensíveis, quem pediu o excesso (D73) e quem já decidiu. Conferir nível a nível não basta:
 * N1 {Ana, Bia} pedindo 2 e N2 {Ana, Bia, Davi} pedindo 2 exigem 4 pessoas e só há 3. Vale para
 * solicitação `pendente`.
 */
export function nivelBloqueado(situacao: SituacaoDosNiveis): number | null {
  const impedidos = new Set<string | null>([
    situacao.criadorId,
    ...situacao.editoresSensiveisIds,
    ...situacao.solicitantesIds,
    ...situacao.decisoes.map((decisao) => decisao.usuarioId),
  ]);
  const casamento = new CasamentoDeVagas();
  const bloqueado = situacao.niveis.find(({ nivel, elegiveis }) => {
    const livres = elegiveis.filter((pessoa) => !impedidos.has(pessoa));
    const faltam = nivel.faltam(aprovacoesNoNivel(situacao.decisoes, nivel.ordem));
    return !preencher(casamento, livres, faltam);
  });
  return bloqueado?.nivel.ordem ?? null;
}

/** Ocupa `vagas` vagas iguais; para na primeira que ninguém pode ocupar. */
function preencher(casamento: CasamentoDeVagas, livres: readonly string[], vagas: number): boolean {
  for (let vaga = 0; vaga < vagas; vaga += 1) {
    if (!casamento.ocupar(livres)) return false;
  }
  return true;
}
