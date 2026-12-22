import { ErroRegra } from '../../shared/errors/index.js';
import type { Competencia } from '../valores/competencia.js';
import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import type { Percentual } from '../valores/percentual.js';
import { LinhaDigitavel } from './linha-digitavel.js';
import {
  conferirNaParcela,
  montarParcelamento,
  montarRateio,
  regraDosEncargos,
  type EncargosPedidos,
  type ModoDoParcelamento,
  type PedidoDoParcelamento,
  type PedidoDoRateio,
} from './montadores-do-titulo.js';
import { Parcelamento, type ParcelaInformada, type ParcelaPrevista } from './parcelamento.js';
import type { StatusDaParcela } from './parcela.maquina.js';
import { modoDoRateio, Rateio, type LinhaPorPercentual, type ModoDoRateio } from './rateio.js';
import { RegraDeEncargos } from './regra-de-encargos.js';

/**
 * Teto técnico de parcelas gravadas por título, ativas e canceladas: a parcela que sai é cancelada,
 * nunca apagada, então cada edição que troca parcelas soma linhas.
 */
export const MAXIMO_DE_PARCELAS_DO_TITULO = 1000;

/** Parcela gravada, como a edição a lê (satisfeita por `DadosDaParcela`). */
export interface ParcelaEmEdicao {
  readonly id: string;
  readonly numero: number;
  readonly valor: Dinheiro;
  readonly vencimento: DataDeNegocio;
  readonly contaPrevistaId: string | null;
  readonly status: StatusDaParcela;
  readonly multa: Percentual;
  readonly jurosAoMes: Percentual;
  readonly desconto: Dinheiro;
  readonly descontoAte: DataDeNegocio | null;
  readonly versao: number;
}

/** Linha do rateio gravada (na ordem gravada; satisfeita por `DadosDaLinhaDoRateio`). */
export interface LinhaEmEdicao {
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
  readonly valor: Dinheiro;
  readonly percentual: Percentual | null;
}

/** O título gravado (satisfeito por `DadosDoTitulo`). */
export interface TituloEmEdicao {
  readonly pessoa: { readonly id: string };
  readonly descricao: string;
  readonly documentoNumero: string | null;
  /** Só dígitos. */
  readonly linhaDigitavel: string | null;
  readonly competencia: Competencia;
  readonly valorTotal: Dinheiro;
  readonly parcelas: readonly ParcelaEmEdicao[];
  readonly rateio: readonly LinhaEmEdicao[];
}

/** O PATCH (D54 a): ausente não muda; `null` tira o que aceita nulo. */
export interface PedidoDeEdicao {
  readonly pessoaId?: string | undefined;
  readonly descricao?: string | undefined;
  readonly documentoNumero?: string | null | undefined;
  readonly competencia?: Competencia | undefined;
  /** Como veio (com ou sem separadores). */
  readonly linhaDigitavel?: string | null | undefined;
  readonly contaPrevistaId?: string | null | undefined;
  readonly parcelamento?: PedidoDoParcelamento | undefined;
  readonly rateio?: PedidoDoRateio | undefined;
  readonly encargos?: EncargosPedidos | null | undefined;
}

/** Campos do próprio título depois da edição (a linha em dígitos, ainda não relida). */
export interface CamposDoTituloEditado {
  readonly pessoaId: string;
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly linhaDigitavel: string | null;
  readonly competencia: Competencia;
}

/** Parcela ativa que fica (com o número final). */
export interface ParcelaMantida {
  readonly id: string;
  readonly numero: number;
  readonly valor: Dinheiro;
  readonly vencimento: DataDeNegocio;
  readonly contaPrevistaId: string | null;
  /** Versão lida na trava. */
  readonly versao: number;
  /** Algo da parcela muda (número, valor, vencimento, conta ou encargos): grava e sobe a versão. */
  readonly mudou: boolean;
  readonly mudouValor: boolean;
  readonly mudouVencimento: boolean;
  /** `mudouValor` ou `mudouVencimento`: vira par da RN-07b (D54 j). */
  readonly mudouOPar: boolean;
}

export interface ParcelaCancelada {
  readonly id: string;
  readonly versao: number;
}

/** A linha digitável final (D54 i). */
export interface LinhaDoPlano {
  /** Canônica (sem separadores), ainda não lida; nula = sem linha. */
  readonly digitos: string | null;
  /** Diferente da gravada. */
  readonly mudou: boolean;
  /** Ler (DVs) e conferir com a parcela única: a linha mudou ou a parcela mudou valor/vencimento. */
  readonly aConferir: boolean;
}

export interface ParDaDuplicidade {
  readonly valor: Dinheiro;
  readonly vencimento: DataDeNegocio;
}

/** O que a edição grava (D54). */
export interface PlanoDeEdicao {
  readonly campos: CamposDoTituloEditado;
  /** Σ das parcelas não canceladas (D54 d). */
  readonly valorTotal: Dinheiro;
  readonly mantidas: readonly ParcelaMantida[];
  readonly novas: readonly ParcelaPrevista[];
  /** Conta prevista das parcelas novas (D54 g, parecer). */
  readonly contaDasNovas: string | null;
  readonly canceladas: readonly ParcelaCancelada[];
  /** Os encargos finais, iguais em todas as parcelas (D54 f). */
  readonly encargos: RegraDeEncargos;
  /** Diferentes dos gravados. */
  readonly encargosMudaram: boolean;
  /** Rateio novo; `null` = o gravado fica (D54 e). */
  readonly rateio: Rateio | null;
  /** Pares (valor, vencimento) da RN-07b (D54 j). */
  readonly pares: readonly ParDaDuplicidade[];
  readonly linha: LinhaDoPlano;
  readonly pessoaTrocada: boolean;
}

interface ParcelasFinais {
  readonly parcelas: readonly ParcelaPrevista[];
  readonly total: Dinheiro;
}

interface AjustesDasMantidas {
  readonly conta: string | null | undefined;
  readonly encargosMudaram: boolean;
}

interface Separadas {
  readonly mantidas: readonly ParcelaMantida[];
  readonly novas: readonly ParcelaPrevista[];
  readonly canceladas: readonly ParcelaCancelada[];
}

const ativasDe = (parcelas: readonly ParcelaEmEdicao[]): ParcelaEmEdicao[] =>
  parcelas.filter((parcela) => parcela.status !== 'cancelada').sort((a, b) => a.numero - b.numero);

const informadaDe = (parcela: ParcelaEmEdicao): ParcelaInformada => ({
  id: parcela.id,
  valor: parcela.valor,
  vencimento: parcela.vencimento,
});

/** `manual` (D54 c): todo `id` é de uma parcela não cancelada deste título; senão 422. */
function exigirIdsDasAtivas(parcelas: readonly ParcelaInformada[], ativas: readonly ParcelaEmEdicao[]): void {
  const daqui = new Set(ativas.map((parcela) => parcela.id));
  const alheios = parcelas.flatMap((parcela) =>
    parcela.id === undefined || daqui.has(parcela.id) ? [] : [parcela.id],
  );
  if (alheios.length > 0) throw new ErroRegra('parcela_inexistente', { parcelaIds: [...new Set(alheios)] });
}

/**
 * Um planejador por modo: `manual` leva os ids do corpo; `partes_iguais` reaproveita as ativas pela
 * ordem do número (as k primeiras mudam, sobras saem, faltas entram).
 */
const PLANEJADORES_DAS_PARCELAS: {
  readonly [K in ModoDoParcelamento]: (
    pedido: PedidoDoParcelamento<K>,
    ativas: readonly ParcelaEmEdicao[],
  ) => ParcelasFinais;
} = {
  manual: (pedido, ativas) => {
    exigirIdsDasAtivas(pedido.parcelas, ativas);
    return montarParcelamento(pedido);
  },
  partes_iguais: (pedido, ativas) => {
    const { parcelas, total } = montarParcelamento(pedido);
    return { total, parcelas: parcelas.map((parcela, indice) => ({ ...parcela, id: ativas[indice]?.id })) };
  },
};

/** Sem parcelamento no corpo: as ativas como estão, renumeradas pelo vencimento (empate: número). */
function parcelasFinais<K extends ModoDoParcelamento>(
  pedido: PedidoDoParcelamento<K> | undefined,
  ativas: readonly ParcelaEmEdicao[],
): ParcelasFinais {
  if (pedido === undefined) return Parcelamento.manual(ativas.map(informadaDe));
  const planejar: (pedido: PedidoDoParcelamento<K>, ativas: readonly ParcelaEmEdicao[]) => ParcelasFinais =
    PLANEJADORES_DAS_PARCELAS[pedido.modo];
  return planejar(pedido, ativas);
}

/** Os encargos gravados, lidos da 1ª parcela ativa (invariante: iguais em todas, D52 i). */
export function encargosAtuais(parcelas: readonly ParcelaEmEdicao[]): RegraDeEncargos {
  const [primeira] = ativasDe(parcelas);
  if (primeira === undefined) return RegraDeEncargos.vazia();
  return RegraDeEncargos.de({
    multa: primeira.multa,
    jurosAoMes: primeira.jurosAoMes,
    desconto: primeira.desconto,
    descontoAte: primeira.descontoAte,
  });
}

function mesmaData(a: DataDeNegocio | null, b: DataDeNegocio | null): boolean {
  if (a === null || b === null) return a === b;
  return a.igual(b);
}

function mesmosEncargos(a: RegraDeEncargos, b: RegraDeEncargos): boolean {
  return (
    a.multa.igual(b.multa) &&
    a.jurosAoMes.igual(b.jurosAoMes) &&
    a.desconto.igual(b.desconto) &&
    mesmaData(a.descontoAte, b.descontoAte)
  );
}

/** D54 g (parecer): sem conta no corpo, a nova herda a conta comum a todas as ativas; senão nenhuma. */
function contaDasNovas(pedida: string | null | undefined, ativas: readonly ParcelaEmEdicao[]): string | null {
  if (pedida !== undefined) return pedida;
  const contas = new Set(ativas.map((parcela) => parcela.contaPrevistaId));
  const [unica] = [...contas];
  return contas.size === 1 && unica !== undefined ? unica : null;
}

function mantidaDe(
  prevista: ParcelaPrevista,
  atual: ParcelaEmEdicao,
  ajustes: AjustesDasMantidas,
): ParcelaMantida {
  const conta = ajustes.conta === undefined ? atual.contaPrevistaId : ajustes.conta;
  const mudouValor = !prevista.valor.igual(atual.valor);
  const mudouVencimento = !prevista.vencimento.igual(atual.vencimento);
  const mudouOPar = mudouValor || mudouVencimento;
  const mudou =
    mudouOPar ||
    prevista.numero !== atual.numero ||
    conta !== atual.contaPrevistaId ||
    ajustes.encargosMudaram;
  const { id, versao } = atual;
  const { numero, valor, vencimento } = prevista;
  const mudancas = { mudou, mudouValor, mudouVencimento, mudouOPar };
  return { id, numero, valor, vencimento, contaPrevistaId: conta, versao, ...mudancas };
}

function separar(
  finais: ParcelasFinais,
  ativas: readonly ParcelaEmEdicao[],
  ajustes: AjustesDasMantidas,
): Separadas {
  const porId = new Map(ativas.map((parcela) => [parcela.id, parcela]));
  const mantidas = finais.parcelas.flatMap((prevista) => {
    const atual = prevista.id === undefined ? undefined : porId.get(prevista.id);
    return atual === undefined ? [] : [mantidaDe(prevista, atual, ajustes)];
  });
  const novas = finais.parcelas.filter((prevista) => prevista.id === undefined);
  const ficam = new Set(mantidas.map((mantida) => mantida.id));
  const canceladas = ativas
    .filter((parcela) => !ficam.has(parcela.id))
    .map((parcela) => ({ id: parcela.id, versao: parcela.versao }));
  return { mantidas, novas, canceladas };
}

/** Só a edição que cria parcela é recusada: a que já está no teto continua editável. */
function exigirTetoDeParcelas(atual: TituloEmEdicao, novas: readonly ParcelaPrevista[]): void {
  const total = atual.parcelas.length + novas.length;
  if (novas.length === 0 || total <= MAXIMO_DE_PARCELAS_DO_TITULO) return;
  throw new ErroRegra('titulo_com_parcelas_demais', { limite: MAXIMO_DE_PARCELAS_DO_TITULO, total });
}

const linhasPorPercentual = (linhas: readonly LinhaEmEdicao[]): LinhaPorPercentual[] =>
  linhas.flatMap((linha) => (linha.percentual === null ? [] : [{ ...linha, percentual: linha.percentual }]));

/** O rateio gravado sobre outro total (D54 e), por modo. */
const RATEIO_SOBRE_O_TOTAL: Readonly<
  Record<ModoDoRateio, (linhas: readonly LinhaEmEdicao[], total: Dinheiro) => Rateio>
> = {
  percentual: (linhas, total) => Rateio.porPercentual(total, linhasPorPercentual(linhas)),
  valor: (linhas, total) => Rateio.porValor(total, linhas),
};

/**
 * D54 (e): percentual → reaplica os percentuais gravados sobre o total novo (resto na última, na
 * ordem gravada); valor → as linhas gravadas precisam fechar, senão 422 `rateio_nao_fecha`.
 */
export function rateioDoTotal(linhas: readonly LinhaEmEdicao[], total: Dinheiro): Rateio {
  return RATEIO_SOBRE_O_TOTAL[modoDoRateio(linhas)](linhas, total);
}

function mesmoPercentual(a: Percentual | null, b: Percentual | null): boolean {
  if (a === null || b === null) return a === b;
  return a.igual(b);
}

function mesmaLinha(a: LinhaEmEdicao, b: LinhaEmEdicao): boolean {
  return (
    a.categoriaId === b.categoriaId &&
    a.centroDeCustoId === b.centroDeCustoId &&
    a.valor.igual(b.valor) &&
    mesmoPercentual(a.percentual, b.percentual)
  );
}

const mesmaLinhaEm = (linha: LinhaEmEdicao, gravada: LinhaEmEdicao | undefined): boolean =>
  gravada !== undefined && mesmaLinha(linha, gravada);

/** Mesmas linhas na mesma ordem (reordenar é mudança: o resto muda de linha). */
function mesmoRateio(novo: Rateio, gravado: readonly LinhaEmEdicao[]): boolean {
  const { linhas } = novo;
  return (
    linhas.length === gravado.length && linhas.every((linha, indice) => mesmaLinhaEm(linha, gravado[indice]))
  );
}

function rateioFinal(
  atual: TituloEmEdicao,
  pedido: PedidoDoRateio | undefined,
  total: Dinheiro,
): Rateio | null {
  if (pedido !== undefined) {
    const novo = montarRateio(total, pedido);
    return mesmoRateio(novo, atual.rateio) ? null : novo;
  }
  if (total.igual(atual.valorTotal)) return null;
  return rateioDoTotal(atual.rateio, total);
}

function linhaPedida(atual: TituloEmEdicao, pedido: PedidoDeEdicao): string | null {
  if (pedido.linhaDigitavel === undefined) return atual.linhaDigitavel;
  if (pedido.linhaDigitavel === null) return null;
  return LinhaDigitavel.digitosDe(pedido.linhaDigitavel);
}

/** D54 (i): linha final exige 1 parcela ativa; conflito com o gravado → 422. */
function linhaDoPlano(atual: TituloEmEdicao, pedido: PedidoDeEdicao, separadas: Separadas): LinhaDoPlano {
  const digitos = linhaPedida(atual, pedido);
  const quantidade = separadas.mantidas.length + separadas.novas.length;
  if (digitos !== null && quantidade > 1) {
    throw new ErroRegra('parcelamento_invalido', { motivo: 'linha_digitavel_exige_parcela_unica' });
  }
  const mudou = digitos !== atual.linhaDigitavel;
  const parcelaMudou = separadas.novas.length > 0 || separadas.mantidas.some((mantida) => mantida.mudouOPar);
  return { digitos, mudou, aConferir: digitos !== null && (mudou || parcelaMudou) };
}

function camposFinais(
  atual: TituloEmEdicao,
  pedido: PedidoDeEdicao,
  linha: LinhaDoPlano,
): CamposDoTituloEditado {
  return {
    pessoaId: pedido.pessoaId ?? atual.pessoa.id,
    descricao: pedido.descricao ?? atual.descricao,
    documentoNumero: pedido.documentoNumero === undefined ? atual.documentoNumero : pedido.documentoNumero,
    linhaDigitavel: linha.digitos,
    competencia: pedido.competencia ?? atual.competencia,
  };
}

/** Cada campo do título que pode mudar (tabela no lugar de uma cadeia de `if`). */
const CAMPOS_QUE_MUDAM: readonly ((atual: TituloEmEdicao, campos: CamposDoTituloEditado) => boolean)[] = [
  (atual, campos) => atual.pessoa.id !== campos.pessoaId,
  (atual, campos) => atual.descricao !== campos.descricao,
  (atual, campos) => atual.documentoNumero !== campos.documentoNumero,
  (atual, campos) => atual.linhaDigitavel !== campos.linhaDigitavel,
  (atual, campos) => !atual.competencia.igual(campos.competencia),
];

/** D54 (j): com a pessoa trocada, todas as finais; senão as novas e as que mudaram valor/vencimento. */
function paresDa(separadas: Separadas, pessoaTrocada: boolean): ParDaDuplicidade[] {
  const mudaram = separadas.mantidas.filter((mantida) => pessoaTrocada || mantida.mudouOPar);
  return [...mudaram, ...separadas.novas].map(({ valor, vencimento }) => ({ valor, vencimento }));
}

function houveMudanca(atual: TituloEmEdicao, plano: PlanoDeEdicao): boolean {
  return (
    CAMPOS_QUE_MUDAM.some((mudou) => mudou(atual, plano.campos)) ||
    plano.mantidas.some((mantida) => mantida.mudou) ||
    plano.novas.length > 0 ||
    plano.canceladas.length > 0 ||
    plano.rateio !== null
  );
}

/**
 * O plano da edição do título (D54), puro: parcelas finais pelo modo (ou as ativas renumeradas),
 * encargos conferidos contra todas as finais (`encargos_invalidos` com o número final), rateio
 * sobre o total novo, linha digitável e pares da RN-07b. `null` = nada muda (D54 k). Recusas são
 * 422 do domínio (`parcelamento_invalido`, `parcela_inexistente`, `rateio_*`, `encargos_invalidos`,
 * `titulo_com_parcelas_demais`).
 */
export function planejarEdicao(atual: TituloEmEdicao, pedido: PedidoDeEdicao): PlanoDeEdicao | null {
  const ativas = ativasDe(atual.parcelas);
  const finais = parcelasFinais(pedido.parcelamento, ativas);
  const gravados = encargosAtuais(ativas);
  const encargos = pedido.encargos === undefined ? gravados : regraDosEncargos(pedido.encargos);
  for (const parcela of finais.parcelas) conferirNaParcela(encargos, parcela);
  const encargosMudaram = !mesmosEncargos(encargos, gravados);
  const separadas = separar(finais, ativas, { conta: pedido.contaPrevistaId, encargosMudaram });
  exigirTetoDeParcelas(atual, separadas.novas);
  const rateio = rateioFinal(atual, pedido.rateio, finais.total);
  const linha = linhaDoPlano(atual, pedido, separadas);
  const campos = camposFinais(atual, pedido, linha);
  const pessoaTrocada = campos.pessoaId !== atual.pessoa.id;
  const plano: PlanoDeEdicao = {
    ...separadas,
    campos,
    valorTotal: finais.total,
    contaDasNovas: contaDasNovas(pedido.contaPrevistaId, ativas),
    encargos,
    encargosMudaram,
    rateio,
    pares: paresDa(separadas, pessoaTrocada),
    linha,
    pessoaTrocada,
  };
  return houveMudanca(atual, plano) ? plano : null;
}
