// Conta do limite de multa e juros refeita do zero, em centavos e só com o estado final (D69, D72 a, D75, D77 h,
// D82 f): não importa nada da produção, para discordar dela quando ela errar. Também o sorteio repetível.

export interface ParcelaNaConta {
  readonly id: string;
  readonly valor: bigint;
  /** Vencida na data da baixa, com 2% de multa prevista. */
  readonly vencida: boolean;
  /** Teto aprovado; 0 = nenhum. */
  readonly teto: bigint;
  /** As baixas que já estão no livro. */
  readonly pagas: readonly Paga[];
}

export interface Paga {
  readonly principal: bigint;
  readonly encargos: bigint;
}

export interface TituloNaConta {
  readonly id: string;
  readonly aprovado: boolean;
  readonly parcelas: readonly ParcelaNaConta[];
}

export interface ItemNaConta extends Paga {
  readonly titulo: string;
  readonly parcela: string;
}

const soma = (valores: readonly bigint[]): bigint => valores.reduce((total, valor) => total + valor, 0n);

/** 2% com meio para o par. */
export function doisPorCento(valor: bigint): bigint {
  const [inteiro, resto] = [valor / 50n, valor % 50n];
  const sobe = resto > 25n || (resto === 25n && inteiro % 2n === 1n);
  return sobe ? inteiro + 1n : inteiro;
}

const menor = (a: bigint, b: bigint): bigint => (a < b ? a : b);

/** D69: cada baixa traz o que era previsto; por cima, 2% do principal somado, até R$ 50,00. */
export function limiteDaTolerancia(vencida: boolean, principais: readonly bigint[]): bigint {
  const previsto = vencida ? soma(principais.map(doisPorCento)) : 0n;
  return previsto + menor(doisPorCento(soma(principais)), 5_000n);
}

/** A parcela e o que este pedido paga nela, se paga. */
interface NoFim {
  readonly parcela: ParcelaNaConta;
  readonly item: ItemNaConta | undefined;
}

const encargosNoFim = ({ parcela, item }: NoFim): bigint =>
  soma(parcela.pagas.map(({ encargos }) => encargos)) + (item?.encargos ?? 0n);

const descoberta = (noFim: NoFim): boolean => encargosNoFim(noFim) > noFim.parcela.teto;

function passouDaTolerancia(noFim: NoFim): boolean {
  const { parcela, item } = noFim;
  if (item === undefined) return false;
  const previstoAgora = parcela.vencida ? doisPorCento(item.principal) : 0n;
  if (item.encargos <= previstoAgora) return false;
  const principais = [...parcela.pagas, item].map(({ principal }) => principal);
  return encargosNoFim(noFim) > limiteDaTolerancia(parcela.vencida, principais);
}

/** Os encargos descobertos levam o título, que está abaixo de alguma regra, até ela. */
function alcancaOutraRegra(valor: bigint, noFim: readonly NoFim[], regras: readonly bigint[]): boolean {
  const total = valor + soma(noFim.filter(descoberta).map(encargosNoFim));
  return regras.some((minimo) => valor < minimo && minimo <= total);
}

/** As parcelas do pedido que não podem ser pagas assim, em ordem de id. */
export function recusadasNaConta(
  titulos: readonly TituloNaConta[],
  itens: readonly ItemNaConta[],
  regras: readonly bigint[],
): string[] {
  const recusadas = titulos.flatMap(({ id, aprovado, parcelas }) => {
    const noFim = parcelas.map((parcela): NoFim => {
      const item = itens.find((outro) => outro.titulo === id && outro.parcela === parcela.id);
      return { parcela, item };
    });
    const valor = soma(parcelas.map((parcela) => parcela.valor));
    const naFaixa = regras.some((minimo) => minimo <= valor);
    const alcanca = alcancaOutraRegra(valor, noFim, regras);
    const semAprovacao = (n: NoFim): boolean =>
      (n.item?.encargos ?? 0n) > 0n && (alcanca || (naFaixa && passouDaTolerancia(n)));
    const passou = aprovado ? passouDaTolerancia : semAprovacao;
    return noFim.filter((n) => n.item !== undefined && descoberta(n) && passou(n));
  });
  return recusadas.map(({ parcela }) => parcela.id).sort();
}

export interface Sorteio {
  /** Inteiro de `de` a `ate`, inclusive. */
  readonly entre: (de: number, ate: number) => number;
  readonly chance: (porCento: number) => boolean;
  readonly um: <T>(opcoes: readonly [T, ...T[]]) => T;
  readonly embaralhar: <T>(itens: readonly T[]) => T[];
}

/** Congruente linear de 32 bits: a mesma semente dá sempre a mesma sequência. */
export function sorteioDe(semente: number): Sorteio {
  const estado = { valor: semente >>> 0 };
  const fracao = (): number => {
    estado.valor = (Math.imul(estado.valor, 1_664_525) + 1_013_904_223) >>> 0;
    return estado.valor / 2 ** 32;
  };
  const entre = (de: number, ate: number): number => de + Math.floor(fracao() * (ate - de + 1));
  return {
    entre,
    chance: (porCento) => entre(1, 100) <= porCento,
    um: (opcoes) => opcoes[entre(0, opcoes.length - 1)] ?? opcoes[0],
    embaralhar: (itens) =>
      itens
        .map((item) => ({ item, peso: fracao() }))
        .sort((a, b) => a.peso - b.peso)
        .map(({ item }) => item),
  };
}

/** Encargos perto das bordas: nenhum, pouco, o teto e um centavo além, a tolerância e a folga até a regra. */
export function encargosPertoDaBorda(
  sorteio: Sorteio,
  { parcela, principal, folga }: { parcela: ParcelaNaConta; principal: bigint; folga: bigint },
): bigint {
  const pagos = soma(parcela.pagas.map(({ encargos }) => encargos));
  const principais = [...parcela.pagas.map((paga) => paga.principal), principal];
  const tolerancia = limiteDaTolerancia(parcela.vencida, principais);
  const umCentavo = BigInt(sorteio.entre(-1, 1));
  const parte = folga > 0n ? folga / BigInt(sorteio.entre(1, 3)) : 0n;
  const escolhido = sorteio.um([
    0n,
    BigInt(sorteio.entre(1, 6_000)),
    parcela.teto - pagos + umCentavo,
    tolerancia - pagos + umCentavo,
    parte + umCentavo,
    folga / 2n + umCentavo,
    parte - pagos,
  ]);
  return escolhido > 0n ? escolhido : 0n;
}
