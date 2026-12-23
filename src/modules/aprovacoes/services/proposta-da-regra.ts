import type { DadosDoNivel } from '../../../domain/aprovacoes/nivel.js';
import type { DadosDaRegra } from '../../../domain/aprovacoes/regra-de-aprovacao.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { AcaoNaRegra } from '../eventos/eventos-de-aprovacoes.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';
import type { MudancasDaRegra } from '../validators/alterar-regra-de-aprovacao.validator.js';
import type { EntradaDoNivel } from '../validators/campos-da-regra.js';
import type { EntradaCriarRegra } from '../validators/criar-regra-de-aprovacao.validator.js';
import { retratoDosNiveis } from './retrato-da-solicitacao.js';

/** Antes ou depois de uma auditoria da regra. */
export type RetratoDaRegra = Readonly<Record<string, DadoAuditado>>;

/** Os campos editáveis, na ordem do cadastro. */
const CAMPOS = [
  'nome',
  'prioridade',
  'ativo',
  'valorMinimo',
  'valorMaximo',
  'categoriaIds',
  'centroDeCustoIds',
  'niveis',
] as const;
export type CampoDaRegra = (typeof CAMPOS)[number];

/** Como cada campo se compara e se audita. */
const VALOR_DO_CAMPO: Readonly<Record<CampoDaRegra, (regra: DadosDaRegra) => DadoAuditado>> = {
  nome: (regra) => regra.nome,
  prioridade: (regra) => regra.prioridade,
  ativo: (regra) => regra.ativo,
  valorMinimo: (regra) => regra.valorMinimo?.paraDecimal() ?? null,
  valorMaximo: (regra) => regra.valorMaximo?.paraDecimal() ?? null,
  categoriaIds: (regra) => regra.categoriaIds,
  centroDeCustoIds: (regra) => regra.centroDeCustoIds,
  niveis: retratoDosNiveis,
};

/** A posição na lista é a ordem. */
function comOrdem(niveis: readonly EntradaDoNivel[]): DadosDoNivel[] {
  return niveis.map((nivel, indice) => ({ ...nivel, ordem: indice + 1 }));
}

/** As listas de ids são conjuntos: em ordem fixa, a mesma lista em outra ordem não conta como mudança. */
function emOrdemFixa(regra: RegraGravada): RegraGravada {
  return {
    ...regra,
    categoriaIds: regra.categoriaIds.toSorted(),
    centroDeCustoIds: regra.centroDeCustoIds.toSorted(),
    niveis: regra.niveis.map((nivel) => ({ ...nivel, usuarioIds: nivel.usuarioIds.toSorted() })),
  };
}

export function regraNova(id: string, entrada: EntradaCriarRegra): RegraGravada {
  return emOrdemFixa({ ...entrada, id, niveis: comOrdem(entrada.niveis), versao: 1 });
}

/** `null` tira o limite; ausente mantém. */
function faixaAlterada(
  atual: RegraGravada,
  entrada: MudancasDaRegra,
): Pick<RegraGravada, 'valorMinimo' | 'valorMaximo'> {
  return {
    valorMinimo: entrada.valorMinimo === undefined ? atual.valorMinimo : entrada.valorMinimo,
    valorMaximo: entrada.valorMaximo === undefined ? atual.valorMaximo : entrada.valorMaximo,
  };
}

/** A regra gravada com as mudanças do PATCH por cima, na versão lida. */
export function regraAlterada(atual: RegraGravada, entrada: MudancasDaRegra): RegraGravada {
  return emOrdemFixa({
    ...atual,
    ...faixaAlterada(atual, entrada),
    nome: entrada.nome ?? atual.nome,
    prioridade: entrada.prioridade ?? atual.prioridade,
    ativo: entrada.ativo ?? atual.ativo,
    categoriaIds: entrada.categoriaIds ?? atual.categoriaIds,
    centroDeCustoIds: entrada.centroDeCustoIds ?? atual.centroDeCustoIds,
    niveis: entrada.niveis === undefined ? atual.niveis : comOrdem(entrada.niveis),
  });
}

/** Os campos que mudaram, na ordem do cadastro. */
export function camposMudados(atual: RegraGravada, nova: RegraGravada): CampoDaRegra[] {
  const antes = emOrdemFixa(atual);
  return CAMPOS.filter((campo) => {
    const valor = VALOR_DO_CAMPO[campo];
    return JSON.stringify(valor(antes)) !== JSON.stringify(valor(nova));
  });
}

/** O que os administradores precisam saber: ligar ou desligar a regra vale mais que o resto da mudança. */
export function acaoNaRegra(nova: RegraGravada, mudados: readonly CampoDaRegra[]): AcaoNaRegra {
  if (!mudados.includes('ativo')) return 'alterada';
  return nova.ativo ? 'ativada' : 'desativada';
}

/** O nome (sempre: diz qual regra é), os campos dados (todos na criação) e a `versao`. Pessoas só por id. */
export function retratoDaRegra(
  regra: RegraGravada,
  campos: readonly CampoDaRegra[] = CAMPOS,
): RetratoDaRegra {
  return {
    nome: regra.nome,
    ...Object.fromEntries(campos.map((campo) => [campo, VALOR_DO_CAMPO[campo](regra)])),
    versao: regra.versao,
  };
}
