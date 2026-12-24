import { AppError } from '../../../shared/errors/index.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { CRITERIOS_DA_REGRA } from '../criterios-da-regra.js';
import { GUARDS_DA_DECISAO } from '../guards-da-decisao.js';
import { montarNiveis } from '../montar-niveis.js';
import { MotorDeAprovacao } from '../motor-de-aprovacao.js';
import type { Aprovador, DadosDoNivel } from '../nivel.js';
import { OrdemPorExigencia } from '../ordem-por-exigencia.js';
import { montarRegra, type DadosDaRegra, type RegraDeAprovacao } from '../regra-de-aprovacao.js';
import { SelecaoDeRegra } from '../selecao-de-regra.js';
import type { DecisaoRegistrada, SolicitacaoEmDecisao } from '../solicitacao-em-decisao.js';
import type { LinhaParaAprovacao, TituloParaAprovacao } from '../titulo-para-aprovacao.js';

export const centavos = (valor: number): Dinheiro => Dinheiro.deCentavos(BigInt(valor));

export const motor = new MotorDeAprovacao(
  new SelecaoDeRegra(CRITERIOS_DA_REGRA, new OrdemPorExigencia()),
  GUARDS_DA_DECISAO,
);

// Árvores dos cenários: Marketing → Ads, Eventos; Aluguel. Loja → Loja Norte; Matriz.
export const MARKETING = 'cat-marketing';
export const TI = 'cat-ti';
export const LOJA = 'cc-loja';
export const ADS = ['cat-ads', MARKETING];
export const ALUGUEL = ['cat-aluguel'];
export const LOJA_NORTE = ['cc-loja-norte', LOJA];
export const MATRIZ = ['cc-matriz'];

export const linha = (categoria: readonly string[], centro: readonly string[] = []): LinhaParaAprovacao => ({
  categoriaComAncestrais: categoria,
  centroComAncestrais: centro,
});

export const titulo = (total: number, dados: Partial<TituloParaAprovacao> = {}): TituloParaAprovacao => ({
  tipo: 'pagar',
  valorTotal: centavos(total),
  rateio: [linha(ALUGUEL)],
  ...dados,
});

/** Nível de pessoas nomeadas. */
export const nivelDe = (ordem: number, usuarioIds: readonly string[], minimo = 1): DadosDoNivel => ({
  ordem,
  aprovacoesMinimas: minimo,
  usuarioIds,
  papel: null,
});

/** Nível do papel `aprovador`, sem limite de pessoas. */
export const nivelDoPapel = (ordem: number, minimo = 1): DadosDoNivel => ({
  ordem,
  aprovacoesMinimas: minimo,
  usuarioIds: [],
  papel: 'aprovador',
});

export const regra = (dados: Partial<DadosDaRegra> = {}): RegraDeAprovacao =>
  montarRegra({
    id: 'regra-1',
    nome: 'Alçada',
    prioridade: 1,
    ativo: true,
    tipoTitulo: 'pagar',
    valorMinimo: null,
    valorMaximo: null,
    categoriaIds: [],
    centroDeCustoIds: [],
    niveis: [nivelDe(1, ['ana'])],
    ...dados,
  });

export const pessoa = (usuarioId: string, papel: Aprovador['papel'] = 'aprovador'): Aprovador => ({
  usuarioId,
  papel,
});

export const aprovou = (usuarioId: string, nivel = 1): DecisaoRegistrada => ({
  usuarioId,
  nivel,
  decisao: 'aprovar',
});

/** Solicitação pendente no 1º nível, criada por Caio e sem edição sensível. */
export const solicitacao = (
  niveis: readonly DadosDoNivel[],
  dados: Partial<SolicitacaoEmDecisao> = {},
): SolicitacaoEmDecisao => ({
  status: 'pendente',
  nivelAtual: 1,
  niveis: montarNiveis(niveis),
  decisoes: [],
  criadorId: 'caio',
  editoresSensiveisIds: [],
  solicitantesIds: [],
  ...dados,
});

/** [status, código, detalhes] do erro lançado; falha se não lançar `AppError`. */
export function recusaDe(acao: () => unknown): readonly [number, string, unknown] {
  try {
    acao();
  } catch (erro) {
    if (erro instanceof AppError) return [erro.status, erro.codigo, erro.detalhes];
    throw erro;
  }
  throw new Error('deveria ter recusado');
}

/** Todas as ordens possíveis da lista. */
export function permutacoes<T>(itens: readonly T[]): T[][] {
  if (itens.length === 0) return [[]];
  return itens.flatMap((item, indice) =>
    permutacoes(itens.filter((_, outro) => outro !== indice)).map((resto) => [item, ...resto]),
  );
}
