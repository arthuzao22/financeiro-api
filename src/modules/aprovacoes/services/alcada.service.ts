import {
  SEM_FAIXAS,
  type FaixasDeAprovacao,
  type FaixasDoTitulo,
} from '../../../domain/aprovacoes/faixas-de-aprovacao.js';
import type { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import {
  type CondicoesDaRegra,
  montarRegra,
  type RegraDeAprovacao,
} from '../../../domain/aprovacoes/regra-de-aprovacao.js';
import type {
  LinhaParaAprovacao,
  TituloParaAprovacao,
} from '../../../domain/aprovacoes/titulo-para-aprovacao.js';
import type { RegraDoExcesso } from '../../../domain/aprovacoes/regra-do-excesso.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ModulosDaEmpresaService } from '../../organizacoes/services/modulos-da-empresa.service.js';
import type { AncestraisDosDestinosRepository } from '../repositories/ancestrais-dos-destinos.repository.js';
import type {
  RegraGravada,
  RegrasDeAprovacaoRepository,
} from '../repositories/regras-de-aprovacao.repository.js';
import type { TravaDoModuloRepository } from '../repositories/trava-do-modulo.repository.js';

export interface LinhaNaAlcada {
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
}

export interface TituloNaAlcada {
  readonly tipo: TipoDoTitulo;
  /** Soma das parcelas não canceladas, sem multa, juros nem desconto (RN-09, D61 a). */
  readonly valorTotal: Dinheiro;
  readonly rateio: readonly LinhaNaAlcada[];
}

export interface TituloDaEmpresa {
  readonly organizacaoId: string;
  readonly titulo: TituloNaAlcada;
}

export interface TitulosDaEmpresa {
  readonly organizacaoId: string;
  /** Por id. */
  readonly titulos: ReadonlyMap<string, TituloNaAlcada>;
}

export interface ConsultaDaAlcada extends TituloDaEmpresa {
  /** O título já está em aprovação: as regras valem mesmo com o módulo desligado. */
  readonly emAprovacao: boolean;
}

export interface ConsultaDoExcesso extends TituloDaEmpresa {
  /** Valor do título com multa e juros pagos, aprovados e pedidos (`totalComPedidos`). */
  readonly total: Dinheiro;
  /** O título tem `aprovado_em`. */
  readonly aprovado: boolean;
}

/** Para quem consulta a alçada de outro módulo não importar o repository. */
export type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';

/** Como a alçada foi resolvida (auditada em `titulo.criar` e `titulo.editar`, RN-18). */
export type SituacaoNaAlcada = 'modulo_desligado' | 'sem_regra' | 'com_regra';

/** A regra vem travada até o fim da transação; `situacao` nula = as regras não foram consultadas. */
export type ResultadoDaAlcada =
  | { readonly situacao: 'com_regra'; readonly regra: RegraGravada }
  | { readonly situacao: Exclude<SituacaoNaAlcada, 'com_regra'> | null; readonly regra: null };

export interface DependenciasDaAlcada {
  readonly trava: Pick<TravaDoModuloRepository, 'compartilhar'>;
  readonly modulos: Pick<ModulosDaEmpresaService, 'contratadosNa'>;
  readonly regras: Pick<
    RegrasDeAprovacaoRepository,
    'travarAtivas' | 'travarCondicoesDasAtivas' | 'lerCondicoesDasAtivas'
  >;
  readonly ancestrais: Pick<AncestraisDosDestinosRepository, 'categorias' | 'centros'>;
  readonly motor: MotorDeAprovacao;
  readonly faixas: FaixasDeAprovacao;
  readonly doExcesso: RegraDoExcesso;
}

/** Cada categoria e cada centro com os ancestrais. */
interface Arvores {
  readonly categorias: ReadonlyMap<string, readonly string[]>;
  readonly centros: ReadonlyMap<string, readonly string[]>;
}

const NAO_CONSULTADA: ResultadoDaAlcada = { situacao: null, regra: null };
const MODULO_DESLIGADO: ResultadoDaAlcada = { situacao: 'modulo_desligado', regra: null };
const SEM_REGRA: ResultadoDaAlcada = { situacao: 'sem_regra', regra: null };

/** A chave do título consultado sozinho. */
const O_UNICO = 'titulo';

const semRepetir = (ids: readonly (string | null)[]): string[] =>
  [...new Set(ids)].filter((id): id is string => id !== null);

/** Falha fechada: dado que as conferências anteriores garantem; sem ele, erro, nunca título sem alçada. */
function exigida<T>(valor: T | undefined, nome: string): T {
  if (valor === undefined) throw new Error(`Alçada: dado ausente na transação (${nome}).`);
  return valor;
}

function paraAprovacao(titulo: TituloNaAlcada, { categorias, centros }: Arvores): TituloParaAprovacao {
  const { tipo, valorTotal } = titulo;
  const rateio = titulo.rateio.map(({ categoriaId, centroDeCustoId }): LinhaParaAprovacao => ({
    categoriaComAncestrais: exigida(categorias.get(categoriaId), 'categoria do rateio'),
    centroComAncestrais:
      centroDeCustoId === null ? [] : exigida(centros.get(centroDeCustoId), 'centro do rateio'),
  }));
  return { tipo, valorTotal, rateio };
}

/**
 * A regra de aprovação que o título precisa cumprir (S5.4; RN-09, D60 e, D61 a), na transação de quem
 * grava o título. Trava compartilhada do módulo → módulos contratados, relidos em outro comando → todas
 * as regras ativas travadas (`FOR SHARE`) e só depois lidas → ancestrais do rateio → motor. A regra
 * mudada antes da trava já aparece; quem quer mudá-la depois espera o título. Regra nova confirmada no
 * meio equivale a título lançado antes dela (D60 f).
 */
export class AlcadaService {
  constructor(private readonly deps: DependenciasDaAlcada) {}

  /** Só o título a pagar consulta as regras (RN-09); sem regra, o título não precisa de aprovação. */
  async regraPara(tx: Tx, consulta: ConsultaDaAlcada): Promise<ResultadoDaAlcada> {
    const { titulo } = consulta;
    if (titulo.tipo !== 'pagar') return NAO_CONSULTADA;
    const regras = await this.regrasVigentes(tx, consulta);
    if (regras === null) return MODULO_DESLIGADO;
    if (regras.length === 0) return SEM_REGRA;
    const escolhida = await this.escolher(tx, consulta, regras.map(montarRegra));
    if (escolhida === null) return SEM_REGRA;
    const gravada = regras.find((regra) => regra.id === escolhida.id);
    return { situacao: 'com_regra', regra: exigida(gravada, 'regra escolhida') };
  }

  /**
   * Até onde multa e juros podem levar o título sem aprovação (D75), com as mesmas travas de `regraPara`,
   * mas sem ler os níveis, que não contam aqui. Módulo não contratado, mesmo com título aguardando, ou
   * empresa sem regra: `SEM_FAIXAS` (D75 g).
   */
  async faixasPara(tx: Tx, { organizacaoId, titulo }: TituloDaEmpresa): Promise<FaixasDoTitulo> {
    const faixas = await this.faixasDeVarios(tx, { organizacaoId, titulos: new Map([[O_UNICO, titulo]]) });
    return exigida(faixas.get(O_UNICO), 'faixas do título');
  }

  /**
   * As de `faixasPara` para vários títulos: trava o módulo e as regras uma vez e lê os ancestrais de todos
   * os rateios juntos. Vem uma entrada por título; sem nenhum a pagar, nada é travado nem lido.
   */
  async faixasDeVarios(
    tx: Tx,
    { organizacaoId, titulos }: TitulosDaEmpresa,
  ): Promise<ReadonlyMap<string, FaixasDoTitulo>> {
    const semFaixas = new Map([...titulos.keys()].map((id) => [id, SEM_FAIXAS]));
    const aPagar = new Map([...titulos].filter(([, { tipo }]) => tipo === 'pagar'));
    if (aPagar.size === 0) return semFaixas;
    if (!(await this.travarModulo(tx, { organizacaoId, emAprovacao: false }))) return semFaixas;
    const regras = await this.deps.regras.travarCondicoesDasAtivas(tx, organizacaoId);
    const faixas = await this.faixasCom(tx, { organizacaoId, titulos: aPagar }, regras);
    return new Map([...semFaixas, ...faixas]);
  }

  /**
   * As de `faixasPara` sem trava nenhuma, para a prévia da baixa (S6.5b2): não espera quem muda a regra ou
   * tira o módulo, e nada garante que valham depois. NUNCA para gravar.
   */
  async faixasParaConsulta(tx: Tx, consulta: TituloDaEmpresa): Promise<FaixasDoTitulo> {
    const { organizacaoId, titulo } = consulta;
    if (titulo.tipo !== 'pagar') return SEM_FAIXAS;
    if (!(await this.contratada(tx, organizacaoId))) return SEM_FAIXAS;
    const regras = await this.deps.regras.lerCondicoesDasAtivas(tx, organizacaoId);
    const faixas = await this.faixasCom(tx, { organizacaoId, titulos: new Map([[O_UNICO, titulo]]) }, regras);
    return exigida(faixas.get(O_UNICO), 'faixas do título');
  }

  /**
   * Quem decide o pedido de excesso de multa e juros (D75 e, D77 a, c, i), com as mesmas travas de
   * `regraPara`. `null` = módulo não contratado ou nenhuma regra: no título aprovado, vale o retrato da
   * aprovação dele.
   */
  async regraDoExcesso(tx: Tx, consulta: ConsultaDoExcesso): Promise<RegraGravada | null> {
    const regras = (await this.regrasVigentes(tx, { ...consulta, emAprovacao: false })) ?? [];
    if (regras.length === 0) return null;
    const { total, aprovado } = consulta;
    const titulo = await this.paraAprovacao(tx, consulta);
    const escolhida = this.deps.doExcesso.escolher({ titulo, total, aprovado }, regras.map(montarRegra));
    if (escolhida === null) return null;
    return exigida(
      regras.find((regra) => regra.id === escolhida.id),
      'regra do excesso',
    );
  }

  /**
   * O módulo de aprovações é **contratado** (não só efetivo por haver título aguardando). Para gravar, só
   * depois de `regraPara`, que segura a trava compartilhada: ninguém desliga o módulo no meio.
   */
  async contratada(tx: Tx, organizacaoId: string): Promise<boolean> {
    return (await this.deps.modulos.contratadosNa(tx, organizacaoId)).tem('aprovacoes');
  }

  /** O título cabe nas condições de `regra`, com os ancestrais de hoje, seja ela uma regra viva ou não. */
  async cabeNa(tx: Tx, consulta: TituloDaEmpresa, regra: RegraDeAprovacao): Promise<boolean> {
    return (await this.escolher(tx, consulta, [regra])) !== null;
  }

  private async escolher(
    tx: Tx,
    consulta: TituloDaEmpresa,
    regras: readonly RegraDeAprovacao[],
  ): Promise<RegraDeAprovacao | null> {
    return this.deps.motor.regraPara(await this.paraAprovacao(tx, consulta), regras);
  }

  private async faixasCom(
    tx: Tx,
    { organizacaoId, titulos }: TitulosDaEmpresa,
    regras: readonly CondicoesDaRegra[],
  ): Promise<ReadonlyMap<string, FaixasDoTitulo>> {
    if (regras.length === 0) return new Map([...titulos.keys()].map((id) => [id, SEM_FAIXAS]));
    const linhas = [...titulos.values()].flatMap(({ rateio }) => rateio);
    const arvores = await this.arvoresDe(tx, organizacaoId, linhas);
    return new Map(
      [...titulos].map(([id, titulo]) => [
        id,
        this.deps.faixas.doTitulo(paraAprovacao(titulo, arvores), regras),
      ]),
    );
  }

  private async paraAprovacao(
    tx: Tx,
    { organizacaoId, titulo }: TituloDaEmpresa,
  ): Promise<TituloParaAprovacao> {
    return paraAprovacao(titulo, await this.arvoresDe(tx, organizacaoId, titulo.rateio));
  }

  /** Trava compartilhada do módulo → contratados, em outro comando → regras ativas travadas; `null` = desligado. */
  private async regrasVigentes(tx: Tx, consulta: ConsultaDaAlcada): Promise<RegraGravada[] | null> {
    if (!(await this.travarModulo(tx, consulta))) return null;
    return this.deps.regras.travarAtivas(tx, consulta.organizacaoId);
  }

  /** A trava compartilhada e, em outro comando, se as regras valem para o título. */
  private async travarModulo(
    tx: Tx,
    { organizacaoId, emAprovacao }: Omit<ConsultaDaAlcada, 'titulo'>,
  ): Promise<boolean> {
    await this.deps.trava.compartilhar(tx);
    if (emAprovacao) return true;
    return this.contratada(tx, organizacaoId);
  }

  private async arvoresDe(tx: Tx, organizacaoId: string, linhas: readonly LinhaNaAlcada[]): Promise<Arvores> {
    const categoriaIds = semRepetir(linhas.map((linha) => linha.categoriaId));
    const centroIds = semRepetir(linhas.map((linha) => linha.centroDeCustoId));
    const categorias = await this.deps.ancestrais.categorias(tx, { organizacaoId, ids: categoriaIds });
    const centros = await this.deps.ancestrais.centros(tx, { organizacaoId, ids: centroIds });
    return { categorias, centros };
  }
}
