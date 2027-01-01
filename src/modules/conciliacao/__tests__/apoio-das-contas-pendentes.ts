// S7.9c (QA) · apoio dos casos por conta: o que as duas rotas de pendentes dizem de uma conta, a baixa em qualquer
// data e conta, e as situações de várias movimentações. Dinheiro em centavos.
import { expect } from 'vitest';
import { pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { type Linha, linhasDe } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { pendentesDe, pendentesNoLivroDe } from './apoio-dos-pendentes.js';
import { type Cena, decimal, novaParcela } from './apoio-das-sugestoes.js';

export interface ContaPendente {
  readonly ativa: boolean;
  /** `início a fim`, ou `null`. */
  readonly periodo: string | null;
  /** `L` linhas, `M` movimentações e `N` nascidas do extrato, como em `lmn`. */
  readonly pendentes: string;
}

export async function naConta(cena: Cena, contaId: string): Promise<ContaPendente> {
  const doExtrato = (await pendentesDe(cena)).contas.find((conta) => conta.contaId === contaId);
  const doLivro = (await pendentesNoLivroDe(cena)).contas.find((conta) => conta.contaId === contaId);
  if (doExtrato === undefined || doLivro === undefined) throw new Error('conta fora da resposta');
  expect(doLivro.ativa).toBe(doExtrato.ativa);
  const { ativa, periodo, linhasPendentes: l } = doExtrato;
  const { movimentacoesPendentes: m, nascidasDoExtrato: n } = doLivro;
  return {
    ativa,
    periodo: periodo === null ? null : `${periodo.inicio} a ${periodo.fim}`,
    pendentes: `L${String(l)} M${String(m)} N${String(n)}`,
  };
}

export interface NovaBaixa {
  readonly tipo?: 'pagar' | 'receber';
  readonly centavos: bigint;
  /** `AAAA-MM-DD`. */
  readonly data: string;
  /** Padrão: a da cena. */
  readonly contaId?: string;
}

/** Um título só para isto e a baixa dele inteiro; devolve o id no livro. */
export async function baixaEm(
  cena: Cena,
  { tipo = 'pagar', centavos, data, contaId = cena.contaId }: NovaBaixa,
): Promise<string> {
  const titulo = await novaParcela(cena, { tipo, centavos, dia: 1, extras: { vencimento: '2027-06-01' } });
  const corpo = { contaId, valorPago: decimal(centavos), dataEfetiva: data };
  return (await pagarOk(cena, titulo, corpo)).baixa.id;
}

/** As situações, na ordem pedida, lidas numa página só. */
export async function situacoesDe(cena: Cena, ids: readonly string[]): Promise<(string | undefined)[]> {
  const lidas = new Map((await linhasDe(cena, { limite: 200 })).map((linha) => [linha.id, linha]));
  return ids.map((id) => lidas.get(id)?.situacaoConciliacao);
}

/** Todas as páginas do livro, com este limite. */
export async function paginasDoLivro(
  ler: (consulta: object) => Promise<{ dados: Linha[]; meta: { proximoCursor: string | null } }>,
  limite: number,
): Promise<Linha[][]> {
  const paginas: Linha[][] = [];
  let cursor: string | null = null;
  do {
    const lida = await ler({ limite, ...(cursor !== null && { cursor }) });
    paginas.push(lida.dados);
    cursor = lida.meta.proximoCursor;
  } while (cursor !== null && paginas.length < 500);
  return paginas;
}
