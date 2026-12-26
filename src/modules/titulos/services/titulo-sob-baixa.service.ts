import type { Baixa } from '../../../domain/baixas/baixa.js';
import type { ParcelaReaberta } from '../../../domain/baixas/estorno.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { cadastroAlteradoNaBaixa } from '../../../domain/titulos/aviso-de-cadastro.js';
import { maquinaDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import { maquinaDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import { ErroConflito, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { TituloDto, TituloMapper } from '../mappers/titulo.mapper.js';
import type {
  ChavesDeParcelas,
  ChavesDeTitulos,
  DestinoDoRateio,
  ParcelaParaBaixa,
  ParcelasPorTitulo,
  RateiosPorTitulo,
  SituacaoDaParcela,
  TituloParaBaixa,
  TituloParaBaixaRepository,
} from '../repositories/titulo-para-baixa.repository.js';
import type { ChaveDoTitulo, TitulosRepository } from '../repositories/titulos.repository.js';

export type { ParcelaParaBaixa, SituacaoDaParcela, TituloParaBaixa };

export interface DependenciasDoTituloSobBaixa {
  readonly paraBaixa: TituloParaBaixaRepository;
  readonly titulos: TitulosRepository;
  readonly executor: ExecutorDeTransicao;
  readonly mapper: TituloMapper;
}

export interface BaixaNaParcela {
  readonly parcela: ParcelaParaBaixa;
  readonly baixa: Pick<Baixa, 'situacao' | 'valorBaixado'>;
}

/** As baixas já lançadas no livro, uma por parcela, com o título e as parcelas como travados antes delas. */
export interface BaixasNoTitulo {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
  readonly titulo: TituloParaBaixa;
  /** Todas as não canceladas do título. */
  readonly parcelas: readonly ParcelaParaBaixa[];
  readonly baixas: readonly BaixaNaParcela[];
}

export interface EstornoNaParcela {
  readonly parcela: Pick<ParcelaParaBaixa, 'id' | 'versao'>;
  /** De `Estorno.reabrir`. */
  readonly reaberta: ParcelaReaberta;
}

/** O estorno já lançado no livro, com os títulos e as parcelas como travados antes dele. */
export interface BaixasDesfeitas {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
  /** Todos os que a movimentação pagou, cada um uma vez. */
  readonly titulos: readonly Pick<TituloParaBaixa, 'id' | 'status' | 'versao'>[];
  /** Todas as que ela pagou, cada uma uma vez. */
  readonly parcelas: readonly EstornoNaParcela[];
}

/** Toda parcela do título já estava quitada ou é quitada por uma destas baixas. */
function quitamOTitulo({ parcelas, baixas }: BaixasNoTitulo): boolean {
  const quitadas = baixas.filter(({ baixa }) => baixa.situacao === 'liquidada');
  const ids = new Set(quitadas.map(({ parcela }) => parcela.id));
  return parcelas.every(({ id, status }) => status === 'liquidada' || ids.has(id));
}

function exigirTitulo(titulo: TituloParaBaixa | null): TituloParaBaixa {
  if (titulo === null) throw new ErroNaoEncontrado('Título');
  return titulo;
}

/** O título e as parcelas como o módulo `baixas` os usa, sempre na transação de quem chama. */
export class TituloSobBaixaService {
  constructor(private readonly deps: DependenciasDoTituloSobBaixa) {}

  /** `FOR NO KEY UPDATE`; inexistente ou de outra empresa → 404. */
  async travar(tx: Tx, chave: ChaveDoTitulo): Promise<TituloParaBaixa> {
    const { organizacaoId, id } = chave;
    const [titulo = null] = await this.travarVarios(tx, { organizacaoId, ids: [id] });
    return exigirTitulo(titulo);
  }

  /** Num comando só, por id; o inexistente ou de outra empresa não vem, e quem chama o recusa. */
  async travarVarios(tx: Tx, chaves: ChavesDeTitulos): Promise<TituloParaBaixa[]> {
    return this.deps.paraBaixa.travarTitulos(tx, chaves);
  }

  /** Só leitura, para a prévia (S6.5b); inexistente ou de outra empresa → 404. */
  async ler(tx: Tx, chave: ChaveDoTitulo): Promise<TituloParaBaixa> {
    return exigirTitulo(await this.deps.paraBaixa.lerTitulo(tx, chave));
  }

  /** Como estão agora, numa leitura só e por id, para a resposta da baixa de vários (S6.6c). */
  async lerVarios(tx: Tx, chaves: ChavesDeTitulos): Promise<TituloParaBaixa[]> {
    return this.deps.paraBaixa.lerTitulos(tx, chaves);
  }

  /** As não canceladas, `FOR UPDATE` por id. Trave os títulos antes e use os ids que a trava devolveu. */
  async travarParcelas(tx: Tx, titulos: ChavesDeTitulos): Promise<ParcelasPorTitulo> {
    return this.deps.paraBaixa.travarParcelas(tx, titulos);
  }

  /** Id da parcela → o título dela, canceladas inclusive, para a repetição da baixa. Só leitura. */
  async titulosDasParcelas(tx: Tx, parcelas: ChavesDeParcelas): Promise<ReadonlyMap<string, string>> {
    return this.deps.paraBaixa.titulosDasParcelas(tx, parcelas);
  }

  /** Como estão agora, canceladas inclusive, por id, para a resposta do estorno. Só leitura. */
  async situacoesDasParcelas(tx: Tx, parcelas: ChavesDeParcelas): Promise<SituacaoDaParcela[]> {
    return this.deps.paraBaixa.situacoesDasParcelas(tx, parcelas);
  }

  /** As não canceladas, só leitura. Leia no mesmo retrato do título (`retratoUnico`). */
  async lerParcelas(tx: Tx, chave: ChaveDoTitulo): Promise<ParcelaParaBaixa[]> {
    return this.deps.paraBaixa.lerParcelas(tx, chave);
  }

  /**
   * O aviso da baixa e da prévia (D79), com o título já travado ou lido e a pessoa de agora.
   */
  async cadastroAlterado(tx: Tx, organizacaoId: string, titulo: TituloParaBaixa): Promise<boolean> {
    return (await this.cadastrosAlterados(tx, organizacaoId, [titulo])).has(titulo.id);
  }

  /** Os que avisam, numa leitura só. O título a receber nunca avisa: sem nenhum a pagar, nem lê a pessoa. */
  async cadastrosAlterados(
    tx: Tx,
    organizacaoId: string,
    titulos: readonly TituloParaBaixa[],
  ): Promise<ReadonlySet<string>> {
    const aPagar = titulos.filter(({ tipo }) => tipo === 'pagar');
    if (aPagar.length === 0) return new Set();
    const chaves = { organizacaoId, ids: aPagar.map(({ id }) => id) };
    const mudados = await this.deps.paraBaixa.comDadosDePagamentoMudados(tx, chaves);
    const avisam = aPagar.filter((titulo) =>
      cadastroAlteradoNaBaixa({ ...titulo, dadosMudaram: mudados.has(titulo.id) }),
    );
    return new Set(avisam.map(({ id }) => id));
  }

  /** Categoria e centro de cada linha do rateio, para a alçada (D75). Para gravar, trave o título antes. */
  async rateioDo(tx: Tx, { organizacaoId, id }: ChaveDoTitulo): Promise<readonly DestinoDoRateio[]> {
    return (await this.rateiosDe(tx, { organizacaoId, ids: [id] })).get(id) ?? [];
  }

  /** Os de vários títulos, numa leitura só. */
  async rateiosDe(tx: Tx, titulos: ChavesDeTitulos): Promise<RateiosPorTitulo> {
    return this.deps.paraBaixa.destinosDosRateios(tx, titulos);
  }

  /**
   * Todas as baixas do título na movimentação, de uma vez: primeiro as parcelas, porque `valor_baixado` só
   * sobe com ele aberto, e depois o título. A versão dele sobe uma vez, e não uma por parcela.
   */
  async aplicar(tx: Tx, aplicadas: BaixasNoTitulo): Promise<void> {
    for (const baixa of aplicadas.baixas) await this.baixarParcela(tx, aplicadas, baixa);
    if (quitamOTitulo(aplicadas)) {
      await this.liquidarTitulo(tx, aplicadas);
      return;
    }
    const { ator, titulo } = aplicadas;
    const chave = { organizacaoId: ator.organizacaoId, id: titulo.id };
    if (!(await this.deps.titulos.subirVersao(tx, chave, titulo.versao))) {
      throw new ErroConflito('estado_alterado');
    }
  }

  /**
   * Desfaz a movimentação em todos os títulos dela, depois do estorno no livro (`valor_baixado` só cai com
   * ele): primeiro os títulos, depois as parcelas, a ordem do docs/02 §7. A versão de cada título sobe uma
   * vez, transitando ou não (D83 d). A aprovação não é tocada (D83 c).
   */
  async desfazer(tx: Tx, desfeitas: BaixasDesfeitas): Promise<void> {
    await this.reabrirTitulos(tx, desfeitas);
    await this.reabrirParcelas(tx, desfeitas);
  }

  /** O título completo, como as outras rotas o devolvem. */
  async reler(
    tx: Tx,
    { id, ator, hoje }: { id: string; ator: Ator; hoje: DataDeNegocio },
  ): Promise<TituloDto> {
    const dados = await this.deps.titulos.relerTravado(tx, { organizacaoId: ator.organizacaoId, id });
    return this.deps.mapper.paraDto(dados, ator, hoje);
  }

  private async reabrirTitulos(tx: Tx, { ator, origem, titulos }: BaixasDesfeitas): Promise<void> {
    const liquidados = titulos.filter(({ status }) => status === 'liquidado');
    const outros = titulos.filter(({ status }) => status !== 'liquidado');
    await this.deps.executor.executarEmLote(tx, {
      maquina: maquinaDoTitulo,
      tabela: 'titulos',
      alvos: liquidados.map(({ id, versao }) => ({ id, versao })),
      acao: 'reabrir',
      contexto: { temBaixas: true },
      ator,
      origem: 'sistema',
      requisicao: origem,
    });
    if (outros.length === 0) return;
    if (!(await this.deps.titulos.subirVersoes(tx, ator.organizacaoId, outros))) {
      throw new ErroConflito('estado_alterado');
    }
  }

  /** As zeradas num lote; as que têm outra baixa, uma a uma, porque o saldo de cada uma é outro. */
  private async reabrirParcelas(tx: Tx, { ator, origem, parcelas }: BaixasDesfeitas): Promise<void> {
    const comum = {
      maquina: maquinaDaParcela,
      contexto: null,
      ator,
      origem: 'sistema',
      requisicao: origem,
    } as const;
    const zeradas = parcelas.filter(({ reaberta }) => reaberta.situacao === 'aberta');
    const comOutraBaixa = parcelas.filter(({ reaberta }) => reaberta.situacao !== 'aberta');
    await this.deps.executor.executarEmLote(tx, {
      ...comum,
      tabela: 'parcelas',
      alvos: zeradas.map(({ parcela: { id, versao } }) => ({ id, versao })),
      acao: 'estornar_para_aberta',
      campos: { valor_baixado: Dinheiro.zero().paraDecimal() },
    });
    for (const { parcela, reaberta } of comOutraBaixa) {
      await this.deps.executor.executar(tx, {
        ...comum,
        alvo: { tabela: 'parcelas', id: parcela.id },
        versao: parcela.versao,
        acao: 'estornar_para_parcial',
        campos: { valor_baixado: reaberta.valorBaixado.paraDecimal() },
      });
    }
  }

  private async baixarParcela(
    tx: Tx,
    { ator, origem }: BaixasNoTitulo,
    { parcela, baixa }: BaixaNaParcela,
  ): Promise<void> {
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaParcela,
      alvo: { tabela: 'parcelas', id: parcela.id },
      versao: parcela.versao,
      acao: baixa.situacao === 'liquidada' ? 'liquidar' : 'baixar_parcial',
      contexto: null,
      ator,
      origem: 'sistema',
      requisicao: origem,
      campos: { valor_baixado: baixa.valorBaixado.paraDecimal() },
    });
  }

  private async liquidarTitulo(tx: Tx, { ator, origem, titulo }: BaixasNoTitulo): Promise<void> {
    await this.deps.executor.executar(tx, {
      maquina: maquinaDoTitulo,
      alvo: { tabela: 'titulos', id: titulo.id },
      versao: titulo.versao,
      acao: 'liquidar',
      contexto: { temBaixas: true },
      ator,
      origem: 'sistema',
      requisicao: origem,
    });
  }
}
