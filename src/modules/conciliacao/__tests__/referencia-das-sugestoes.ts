// S7.6 (QA) · as sugestões refeitas do jeito ingênuo: cada linha contra cada movimentação e parcela, em memória,
// só com o que dizem a RN-20, a D50 c, a D83 k, a D91 e a D100. Não usa nada do domínio nem do banco.
import type { Item } from './apoio-das-sugestoes.js';
import type { Carga, LinhaCrua, MovimentacaoCrua, ParcelaCrua } from './carga-direta.js';

export interface SugestaoEsperada {
  readonly tipo: string;
  readonly id: string;
  readonly pontos: number;
  readonly confianca: string;
  readonly motivos: { readonly valor: number; readonly data: number; readonly texto: number };
  readonly estornada: boolean | null;
  /** Em centavos; só na parcela. */
  readonly saldo: number | null;
  readonly valorNaData: number | null;
}

export interface LinhaEsperada {
  readonly linhaId: string;
  readonly sugestoes: readonly SugestaoEsperada[];
}

/** Pontos do texto, escritos à mão no teste: 20, 10 ou 0. */
export type PontosDoTexto = (descricao: string, pessoaId: string | null) => number;

const DIA_MS = 86_400_000;
export const diaDe = (data: string): number => Date.parse(`${data}T00:00:00Z`) / DIA_MS;
export const dataDe = (dia: number): string => new Date(dia * DIA_MS).toISOString().slice(0, 10);

const PONTOS_POR_DISTANCIA = [30, 22, 15, 7];

/** Meio para par, numa divisão só. */
function dividir(numerador: bigint, divisor: bigint): number {
  const inteiro = numerador / divisor;
  const dobroDoResto = (numerador % divisor) * 2n;
  const sobe = dobroDoResto > divisor || (dobroDoResto === divisor && inteiro % 2n === 1n);
  return Number(sobe ? inteiro + 1n : inteiro);
}

const SEGUNDA_DEPOIS: Readonly<Record<number, number>> = { 6: 2, 0: 1 };

/** O saldo com multa e juros (depois do vencimento), com desconto (até a data e sem baixa) ou puro. */
export function valorNaData(p: ParcelaCrua, dia: number): number {
  const saldo = p.valor - p.baixado;
  const vencimento = diaDe(p.vencimento);
  const semana = new Date(vencimento * DIA_MS).getUTCDay();
  if (dia > vencimento + (SEGUNDA_DEPOIS[semana] ?? 0)) {
    const multa = dividir(BigInt(saldo) * BigInt(p.multa), 10_000n);
    return saldo + multa + dividir(BigInt(saldo) * BigInt(p.juros) * BigInt(dia - vencimento), 300_000n);
  }
  const noPrazo = p.descontoAte !== null && dia <= diaDe(p.descontoAte);
  return noPrazo && p.baixado === 0 ? saldo - p.desconto : saldo;
}

interface Rival {
  readonly grupo: number;
  readonly dia: number;
  readonly podeSerAlta: boolean;
  readonly contaNoEmpate: boolean;
  readonly sugestao: Omit<SugestaoEsperada, 'confianca'>;
}

const distancia = (linha: LinhaCrua, datas: readonly string[]): number =>
  Math.min(...datas.map((data) => Math.abs(diaDe(data) - diaDe(linha.data))));

const alcanca = (linha: LinhaCrua, m: MovimentacaoCrua): boolean =>
  linha.situacao === 'pendente' && linha.centavos === m.centavos && distancia(linha, [m.data]) <= 3;

/** O ajuste e o estorno dele: nenhum dos dois passa no banco. */
const ehDeAjuste = (m: MovimentacaoCrua, { movimentacoes }: Carga): boolean =>
  [m, ...movimentacoes.filter(({ id }) => id === m.estornoDe)].some(({ tipo }) => tipo === 'ajuste_saldo');

function daMovimentacao(linha: LinhaCrua, m: MovimentacaoCrua, contexto: Contexto): Rival[] {
  const { carga, texto } = contexto;
  if (m.conciliada || ehDeAjuste(m, carga) || !alcanca(linha, m)) return [];
  const estornada = carga.movimentacoes.some(({ estornoDe }) => estornoDe === m.id);
  const disputada = carga.linhas.filter((outra) => alcanca(outra, m)).length > 1;
  const daData = PONTOS_POR_DISTANCIA[distancia(linha, [m.data])] ?? 0;
  const motivos = { valor: 50, data: daData, texto: texto(linha.descricao, m.pessoaId) };
  return [
    {
      grupo: estornada ? 1 : 0,
      dia: diaDe(m.data),
      podeSerAlta: !estornada && m.tipo !== 'estorno' && !disputada,
      contaNoEmpate: !estornada,
      sugestao: {
        tipo: 'movimentacao',
        id: m.id,
        pontos: 50 + daData + motivos.texto,
        motivos,
        estornada,
        saldo: null,
        valorNaData: null,
      },
    },
  ];
}

const aceitaBaixa = (p: ParcelaCrua): boolean =>
  p.statusDoTitulo === 'aberto' && ['aberta', 'parcial'].includes(p.status) && p.valor > p.baixado;

function daParcela(linha: LinhaCrua, p: ParcelaCrua, { texto }: Contexto): Rival[] {
  const saldo = p.valor - p.baixado;
  const longe = distancia(linha, p.agendada === null ? [p.vencimento] : [p.vencimento, p.agendada]);
  const noDia = valorNaData(p, diaDe(linha.data));
  const doLado = (centavos: number): number => (p.tipo === 'pagar' ? -centavos : centavos);
  const mesmoValor = [doLado(saldo), doLado(noDia)].includes(linha.centavos);
  if (!aceitaBaixa(p) || !mesmoValor || longe > 3) return [];
  const motivos = {
    valor: 50,
    data: PONTOS_POR_DISTANCIA[longe] ?? 0,
    texto: texto(linha.descricao, p.pessoaId),
  };
  return [
    {
      grupo: 2,
      dia: diaDe(p.agendada ?? p.vencimento),
      podeSerAlta: false,
      contaNoEmpate: true,
      sugestao: {
        tipo: 'parcela',
        id: p.id,
        pontos: 50 + motivos.data + motivos.texto,
        motivos,
        estornada: null,
        saldo,
        valorNaData: noDia,
      },
    },
  ];
}

interface Contexto {
  readonly carga: Carga;
  readonly texto: PontosDoTexto;
}

/** Grupo, pontos (maior antes), data (mais antiga antes) e id. */
const ordem = (a: Rival, b: Rival): number =>
  a.grupo - b.grupo ||
  b.sugestao.pontos - a.sugestao.pontos ||
  a.dia - b.dia ||
  (a.sugestao.id < b.sugestao.id ? -1 : 1);

/** 80 ou mais e 10 a mais que qualquer outra; o texto parcial não ajuda a própria. */
function confiancaDe(uma: Rival, todas: readonly Rival[]): string {
  const { pontos, motivos } = uma.sugestao;
  const firmes = motivos.texto === 20 ? pontos : pontos - motivos.texto;
  const outras = todas.filter((outra) => outra !== uma && outra.contaNoEmpate);
  const folga = outras.every((outra) => firmes - outra.sugestao.pontos >= 10);
  return uma.podeSerAlta && firmes >= 80 && folga ? 'alta' : 'media';
}

export function referencia(carga: Carga, texto: PontosDoTexto): LinhaEsperada[] {
  const contexto = { carga, texto };
  return carga.linhas
    .filter(({ situacao }) => situacao === 'pendente')
    .sort((a, b) => diaDe(b.data) - diaDe(a.data) || (a.id < b.id ? 1 : -1))
    .map((linha) => {
      const todas = [
        ...carga.movimentacoes.flatMap((m) => daMovimentacao(linha, m, contexto)),
        ...carga.parcelas.flatMap((p) => daParcela(linha, p, contexto)),
      ];
      const sugestoes = [...todas]
        .sort(ordem)
        .slice(0, 5)
        .map((uma) => ({ ...uma.sugestao, confianca: confiancaDe(uma, todas) }));
      return { linhaId: linha.id, sugestoes };
    });
}

const emCentavos = (texto: string | undefined): number | null =>
  texto === undefined ? null : Number(texto.replace('.', ''));

/** A resposta da rota no formato da referência. */
export const daRota = (itens: readonly Item[]): LinhaEsperada[] =>
  itens.map(({ linha, sugestoes }) => ({
    linhaId: linha.id,
    sugestoes: sugestoes.map(({ tipo, id, pontos, confianca, motivos, movimentacao, parcela }) => ({
      tipo,
      id,
      pontos,
      confianca,
      motivos,
      estornada: movimentacao?.estornada ?? null,
      saldo: emCentavos(parcela?.saldo),
      valorNaData: emCentavos(parcela?.valorNaData),
    })),
  }));
