import { comSinal } from '../../../domain/baixas/movimentacao.js';
import {
  type AlvoDaConciliacao,
  chaveDoAlvo,
  naJanelaDe,
  semRepetir,
} from '../../../domain/conciliacao/alvo-da-conciliacao.js';
import { ContagemPorAlvo } from '../../../domain/conciliacao/contagem-por-alvo.js';
import {
  MAXIMO_DE_CANDIDATAS,
  MAXIMO_DE_REGISTROS,
  type TamanhoDaDisputa,
} from '../../../domain/conciliacao/limites-das-sugestoes.js';
import type { Tx } from '../../../infra/db/banco.js';
import type {
  ContaDoExtratoGravado,
  LinhaEmDisputa,
  LinhasPendentesService,
} from '../../extratos/services/linhas-pendentes.service.js';
import type {
  LivroAConciliarService,
  MovimentacaoAConciliar,
} from '../../movimentacoes/services/livro-a-conciliar.service.js';
import type {
  ParcelaAConciliar,
  ParcelasAConciliarService,
  ParcelasDoAlvo,
} from '../../titulos/services/parcelas-a-conciliar.service.js';
import { temOValor } from './candidatas-da-linha.js';

export interface FontesDasDisputas {
  readonly extrato: LinhasPendentesService;
  readonly livro: LivroAConciliarService;
  readonly parcelas: ParcelasAConciliarService;
}

/** O que concorre a um dia e valor, ainda sem ler movimentações e linhas. */
export interface Disputa extends TamanhoDaDisputa {
  readonly alvo: AlvoDaConciliacao;
  /** Onde há movimentação que pode ser dele. */
  readonly noLivro: readonly AlvoDaConciliacao[];
  /** Onde há linha pendente que pode ser de uma dessas movimentações; o próprio alvo, sempre. */
  readonly noExtrato: readonly AlvoDaConciliacao[];
  /** As condições das parcelas que têm o valor dele. */
  readonly chaves: readonly string[];
}

export interface DisputaLida {
  readonly alvo: AlvoDaConciliacao;
  readonly movimentacoes: readonly MovimentacaoAConciliar[];
  readonly parcelas: readonly ParcelaAConciliar[];
  readonly linhas: readonly LinhaEmDisputa[];
}

function agrupar<T>(itens: readonly T[], alvoDe: (item: T) => AlvoDaConciliacao): ReadonlyMap<string, T[]> {
  const grupos = new Map<string, T[]>();
  for (const item of itens) {
    const chave = chaveDoAlvo(alvoDe(item));
    const grupo = grupos.get(chave) ?? [];
    grupo.push(item);
    grupos.set(chave, grupo);
  }
  return grupos;
}

const alvoDaMovimentacao = (movimentacao: MovimentacaoAConciliar): AlvoDaConciliacao => ({
  data: movimentacao.dataEfetiva,
  valor: comSinal(movimentacao),
});

const dos = <T>(grupos: ReadonlyMap<string, T[]>, alvos: readonly AlvoDaConciliacao[]): T[] =>
  alvos.flatMap((alvo) => grupos.get(chaveDoAlvo(alvo)) ?? []);

/**
 * Olhadas por alvo para achar as candidatas: os juros são conferidos aqui, e algumas têm um centavo a mais ou a
 * menos.
 */
const MAXIMO_DE_PARCELAS_OLHADAS = 3_000;
/** Cada alvo percorre as parcelas da janela dele: não adianta medir os que não vão caber na página. */
const ALVOS_POR_VEZ = 20;

const SEM_PARCELAS: ParcelasDoAlvo = { condicoes: [], cortadas: false };

interface ParcelasMedidas {
  readonly alvo: AlvoDaConciliacao;
  readonly chaves: readonly string[];
  readonly quantas: number;
}

/** As que têm o valor do alvo. Se não deu para olhar todas, passa do limite: a linha avisa. */
function medidasDe({ condicoes, cortadas }: ParcelasDoAlvo, alvo: AlvoDaConciliacao): ParcelasMedidas {
  const aceitas = condicoes.filter((condicao) => temOValor(condicao, alvo));
  const quantas = aceitas.reduce((soma, condicao) => soma + condicao.quantas, 0);
  if (cortadas || quantas > MAXIMO_DE_CANDIDATAS) {
    return { alvo, chaves: [], quantas: MAXIMO_DE_CANDIDATAS + 1 };
  }
  return { alvo, chaves: aceitas.map(({ chave }) => chave), quantas };
}

/**
 * Quem disputa cada dia e valor. Conta antes de ler: uma conta com milhares de lançamentos iguais não chega
 * à memória.
 */
export class DisputasService {
  constructor(private readonly fontes: FontesDasDisputas) {}

  /** Uma por alvo, na ordem deles. Quando as parcelas já enchem a página, só os primeiros; ao menos um. */
  async medir(
    tx: Tx,
    conta: ContaDoExtratoGravado,
    alvos: readonly AlvoDaConciliacao[],
  ): Promise<readonly Disputa[]> {
    const { livro, extrato } = this.fontes;
    const dasParcelas = await this.medirParcelas(tx, conta.organizacaoId, alvos);
    const janela = naJanelaDe(dasParcelas.map(({ alvo }) => alvo));
    const doLivro = new ContagemPorAlvo(await livro.contar(tx, conta, janela));
    const semLinhas = dasParcelas.map(({ alvo, chaves, quantas }) => {
      const noLivro = doLivro.comAlguma(naJanelaDe([alvo]));
      const noExtrato = semRepetir([alvo, ...naJanelaDe(noLivro)]);
      return { alvo, noLivro, noExtrato, chaves, candidatas: doLivro.somar(noLivro) + quantas };
    });
    const emDisputa = semRepetir(semLinhas.flatMap(({ noExtrato }) => noExtrato));
    const doExtrato = new ContagemPorAlvo(await extrato.contar(tx, conta, emDisputa));
    return semLinhas.map((disputa) => ({ ...disputa, linhas: doExtrato.somar(disputa.noExtrato) }));
  }

  private async medirParcelas(
    tx: Tx,
    organizacaoId: string,
    alvos: readonly AlvoDaConciliacao[],
  ): Promise<readonly ParcelasMedidas[]> {
    const medidas: ParcelasMedidas[] = [];
    let aLer = 0;
    while (medidas.length < alvos.length && aLer < MAXIMO_DE_REGISTROS) {
      const daVez = alvos.slice(medidas.length, medidas.length + ALVOS_POR_VEZ);
      const busca = { organizacaoId, alvos: daVez };
      const lidas = await this.fontes.parcelas.contar(tx, busca, MAXIMO_DE_PARCELAS_OLHADAS);
      const novas = daVez.map((alvo, i) => medidasDe(lidas[i] ?? SEM_PARCELAS, alvo));
      aLer += novas.reduce((soma, { chaves, quantas }) => soma + (chaves.length > 0 ? quantas : 0), 0);
      medidas.push(...novas);
    }
    return medidas;
  }

  async ler(
    tx: Tx,
    conta: ContaDoExtratoGravado,
    disputas: readonly Disputa[],
  ): Promise<readonly DisputaLida[]> {
    const noLivro = semRepetir(disputas.flatMap((disputa) => disputa.noLivro));
    const movimentacoes = agrupar(await this.fontes.livro.dosAlvos(tx, conta, noLivro), alvoDaMovimentacao);
    const noExtrato = semRepetir(disputas.flatMap((disputa) => disputa.noExtrato));
    const linhas = agrupar(await this.fontes.extrato.dosAlvos(tx, conta, noExtrato), (linha) => linha);
    const parcelas = await this.fontes.parcelas.dosAlvos(tx, {
      organizacaoId: conta.organizacaoId,
      alvos: disputas.map(({ alvo }) => alvo),
      chaves: disputas.flatMap(({ chaves }) => chaves),
    });
    return disputas.map((disputa, indice) => ({
      alvo: disputa.alvo,
      parcelas: parcelas[indice] ?? [],
      movimentacoes: dos(movimentacoes, disputa.noLivro),
      linhas: dos(linhas, disputa.noExtrato),
    }));
  }
}
