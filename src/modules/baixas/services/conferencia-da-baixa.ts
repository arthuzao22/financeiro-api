import { encargosAClassificar, somarEncargos } from '../../../domain/baixas/funcoes-dos-encargos.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ContasParaLancamentoService } from '../../contas-financeiras/services/contas-para-lancamento.service.js';
import type { ClassificacaoDoEncargo } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type { CategoriasPorFuncaoService } from '../../plano-de-contas/services/categorias-por-funcao.service.js';
import type { TituloSobBaixaService } from '../../titulos/services/titulo-sob-baixa.service.js';
import {
  aceitarTitulo,
  type BaixasAConferir,
  conferirParcelas,
  type TituloConferido,
} from './itens-da-baixa.js';
import { exigirMesmaPessoaETipo } from './mesma-pessoa-e-tipo.js';
import { aceitosDe, avaliar, type RecusasDaBaixa, recusasDe } from './recusas-da-baixa.js';

export interface DependenciasDaConferencia {
  readonly titulos: Pick<TituloSobBaixaService, 'travarParcelas'>;
  readonly categorias: Pick<CategoriasPorFuncaoService, 'travar'>;
  readonly contas: Pick<ContasParaLancamentoService, 'travar'>;
  readonly recusas: RecusasDaBaixa;
}

/** Tudo conferido e travado (títulos → parcelas → categorias → conta), pronto para gravar. */
export interface BaixasConferidas {
  readonly tipo: TipoDoTitulo;
  /** A mesma em todos os títulos (D82 a). */
  readonly pessoaId: string;
  /** Na ordem do corpo. */
  readonly titulos: readonly TituloConferido[];
  /** Somadas: uma por componente. */
  readonly classificacoes: readonly ClassificacaoDoEncargo[];
}

/** O que é igual em todos: `exigirMesmaPessoaETipo` já conferiu. */
function emComum([primeiro]: readonly TituloConferido[]): Pick<BaixasConferidas, 'tipo' | 'pessoaId'> {
  if (primeiro === undefined) throw new Error('Baixa sem nenhum título conferido.');
  const { tipo, pessoaId } = primeiro.titulo;
  return { tipo, pessoaId };
}

/**
 * As conferências da baixa que não dependem do limite aprovado (S6.4b, S6.6), as mesmas para baixar uma ou
 * várias parcelas e para pedir o excesso (S6.4e3). O limite fica com quem chama: vem depois das recusas da
 * conta, para ninguém pedir aprovação de um pagamento que seria recusado por outro motivo.
 */
export class ConferenciaDaBaixa {
  constructor(private readonly deps: DependenciasDaConferencia) {}

  /**
   * Recusas, nesta ordem: as do pedido inteiro → em cada item, título, versão, aprovação e estado, parcela e
   * `Baixa.registrar` → conta. As travas seguem a ordem global, um comando por nível. Pagar e receber passam
   * pelas mesmas (S6.5).
   */
  async conferir(tx: Tx, aConferir: BaixasAConferir): Promise<BaixasConferidas> {
    const { pedido, travados, hoje } = aConferir;
    const { ator, contaId, dataEfetiva: data } = pedido;
    const { organizacaoId } = ator;
    this.deps.recusas.exigirDataDoPedido(data, hoje);
    exigirMesmaPessoaETipo([...travados.values()]);
    const titulos = await this.conferirItens(tx, aConferir);
    const conferidas = { ...emComum(titulos), titulos };
    const classificacoes = await this.classificar(tx, organizacaoId, conferidas);
    await this.deps.contas.travar(tx, { organizacaoId, contaId, data });
    return { ...conferidas, classificacoes };
  }

  /** As recusas de títulos e de parcelas são da mesma etapa. Sem título aceito, nem trava as parcelas. */
  private async conferirItens(tx: Tx, aConferir: BaixasAConferir): Promise<readonly TituloConferido[]> {
    const { recusas } = this.deps;
    const { ator, titulos } = aConferir.pedido;
    const avaliados = titulos.map((item) =>
      avaliar({ tituloId: item.tituloId }, () => aceitarTitulo(aConferir, item)),
    );
    const ids = aceitosDe(avaliados).map(({ titulo }) => titulo.id);
    if (ids.length === 0) recusas.exigirNenhuma(recusasDe(avaliados));
    const { organizacaoId } = ator;
    const travadas = await this.deps.titulos.travarParcelas(tx, { organizacaoId, ids });
    const itens = avaliados.map((avaliado) => {
      if ('recusa' in avaliado) return { recusas: [avaliado.recusa], conferidos: [] };
      return conferirParcelas(aConferir, avaliado.aceito, travadas.get(avaliado.aceito.titulo.id) ?? []);
    });
    recusas.exigirNenhuma(itens.flatMap((item) => item.recusas));
    return itens.flatMap(({ conferidos }) => conferidos);
  }

  /** Cada encargo somado, se maior que zero, na categoria da função dele (D72 d), travada. */
  private async classificar(
    tx: Tx,
    organizacaoId: string,
    { tipo, titulos }: Pick<BaixasConferidas, 'tipo' | 'titulos'>,
  ): Promise<ClassificacaoDoEncargo[]> {
    const alocacoes = titulos.flatMap(({ baixas }) => baixas.map(({ baixa }) => baixa.alocacao));
    const encargos = encargosAClassificar(tipo, somarEncargos(alocacoes));
    const funcoes = encargos.map(({ funcao }) => funcao);
    const categorias = await this.deps.categorias.travar(tx, { organizacaoId, funcoes });
    return encargos.map(({ componente, funcao, valor }) => {
      const categoriaId = categorias.get(funcao);
      if (categoriaId === undefined) throw new Error(`Categoria de ${funcao} não veio travada.`);
      return { componente, categoriaId, valor };
    });
  }
}
