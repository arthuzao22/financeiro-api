import { type AlvoDaConciliacao, chaveDoAlvo } from './alvo-da-conciliacao.js';

/** Movimentações e parcelas do valor da linha, na janela. */
export const MAXIMO_DE_CANDIDATAS = 1_000;
/** Linhas pendentes que disputam essas movimentações. */
export const MAXIMO_DE_LINHAS_EM_DISPUTA = 1_000;
/** Pares de linha e candidata avaliados numa consulta. O maior alvo, sozinho, sempre cabe. */
export const MAXIMO_DE_PARES = MAXIMO_DE_CANDIDATAS * MAXIMO_DE_LINHAS_EM_DISPUTA;

/** Candidatas e linhas em disputa lidas por página: a memória não cresce com o que há na empresa. */
export const MAXIMO_DE_REGISTROS = 20_000;

export interface TamanhoDaDisputa {
  readonly candidatas: number;
  readonly linhas: number;
}

/**
 * Acima disto a linha sai sem sugestões e avisando, nunca com um recorte delas. Só depende da linha: a
 * resposta é a mesma em qualquer página. Sem candidata não há o que recortar, por mais linhas iguais que haja.
 */
export const passaDoLimite = ({ candidatas, linhas }: TamanhoDaDisputa): boolean =>
  candidatas > MAXIMO_DE_CANDIDATAS || (candidatas > 0 && linhas > MAXIMO_DE_LINHAS_EM_DISPUTA);

/** Se há o que ler e pontuar. */
export const temSugestoes = (disputa: TamanhoDaDisputa): boolean =>
  disputa.candidatas > 0 && !passaDoLimite(disputa);

/** Quanto a página já leva. */
class Ocupacao {
  private pares = 0;
  private registros = 0;

  /** Falso: esta não cabe mais. */
  acrescentar(disputa: TamanhoDaDisputa): boolean {
    if (!temSugestoes(disputa)) return true;
    this.pares += disputa.candidatas * disputa.linhas;
    this.registros += disputa.candidatas + disputa.linhas;
    return this.pares <= MAXIMO_DE_PARES && this.registros <= MAXIMO_DE_REGISTROS;
  }
}

/**
 * As primeiras linhas que cabem em `MAXIMO_DE_PARES` e `MAXIMO_DE_REGISTROS`: a página fica mais curta e o
 * cursor segue daí. Linhas de mesmo dia e valor são avaliadas juntas e contam uma vez. Para antes da que não
 * foi medida (`undefined`). Com a primeira medida, sempre devolve ao menos uma.
 */
export function linhasQueCabem<L extends AlvoDaConciliacao>(
  linhas: readonly L[],
  disputaDe: (alvo: AlvoDaConciliacao) => TamanhoDaDisputa | undefined,
): readonly L[] {
  const contados = new Set<string>();
  const ocupacao = new Ocupacao();
  const primeiraFora = linhas.findIndex((linha) => {
    const chave = chaveDoAlvo(linha);
    if (contados.has(chave)) return false;
    contados.add(chave);
    const disputa = disputaDe(linha);
    return disputa === undefined || !ocupacao.acrescentar(disputa);
  });
  return primeiraFora === -1 ? linhas : linhas.slice(0, primeiraFora);
}
