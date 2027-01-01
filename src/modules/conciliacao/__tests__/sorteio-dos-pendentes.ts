// S7.9c (QA) · a vida sorteada de uma empresa, com semente fixa: lançar, transferir, estornar, importar, conciliar e
// desfazer, em contas de banco, caixa e uma que termina inativa. Gravado como a aplicação grava, com os gatilhos do
// banco valendo, sem passar pelas rotas (que aceitam 30 escritas por minuto).
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { dono, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { conciliar } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { desfazendo, mudarConta, naSessao } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import {
  classificado,
  estornoDe,
  lancar,
  type NovoLancamento,
  transferencia,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import { livroDa } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { type Sorteio, sorteioDe } from '../../baixas/__tests__/conta-do-limite.js';
import { desfazerConciliacao } from './apoio-da-conciliacao.js';
import { type Cena, decimal, emDezembro, noExtrato, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { vezes } from './carga-direta.js';
import { type Foto, fotoDa, type MovNaFoto } from './referencia-dos-pendentes.js';

interface Rodada {
  readonly cena: Cena;
  readonly s: Sorteio;
  /** Três de banco, a última para desativar, e a caixa. */
  readonly bancos: readonly [string, string, string];
  readonly caixa: string;
}
type Passo = (rodada: Rodada, foto: Foto) => Promise<unknown>;

const DIAS = 28;
const modulo = (centavos: bigint): bigint => (centavos < 0n ? -centavos : centavos);

/** Um item, ou `undefined` se não há nenhum. */
const umDe = <T>({ entre }: Sorteio, itens: readonly T[]): T | undefined => itens[entre(0, itens.length - 1)];

type Tipo = Required<Pick<NovoLancamento, 'tipo' | 'sentido'>>;
const TIPOS: readonly [Tipo, ...Tipo[]] = [
  { tipo: 'tarifa', sentido: 'saida' },
  { tipo: 'rendimento', sentido: 'entrada' },
  { tipo: 'ajuste_saldo', sentido: 'saida' },
  { tipo: 'ajuste_saldo', sentido: 'entrada' },
];

const lancarUma: Passo = async ({ cena, s, bancos, caixa }) => {
  const lancamento = {
    ...s.um(TIPOS),
    contaId: s.um([...bancos, caixa]),
    valor: decimal(BigInt(s.entre(1, 5_000))),
    data: emDezembro(s.entre(1, DIAS)),
    origem: s.chance(30) ? 'conciliacao' : 'manual',
  };
  return lancar(livroDa(cena), classificado(lancamento));
};

const transferir: Passo = async ({ cena, s, bancos, caixa }) => {
  const [contaId = '', outraContaId = ''] = s.embaralhar([...bancos, caixa]);
  const data = emDezembro(s.entre(1, DIAS));
  const pernas = transferencia(
    { ...livroDa(cena), contaId, outraContaId },
    decimal(BigInt(s.entre(1, 5_000))),
  );
  return lancar(livroDa(cena), ...pernas.map((perna) => ({ ...perna, data })));
};

const originalDe = (mov: MovNaFoto): NovoLancamento => ({
  id: mov.id,
  contaId: mov.contaId,
  valor: decimal(modulo(mov.centavos)),
  sentido: mov.sentido,
});

/** Uma não estornada e livre, com a outra perna dela, se houver, também livre. */
const estornar: Passo = async ({ cena, s }, { movs, conciliados }) => {
  const estornadas = new Set(movs.map(({ estornoDe: original }) => original));
  const pernasDe = (mov: MovNaFoto): MovNaFoto[] =>
    mov.parId === null ? [mov] : movs.filter(({ parId }) => parId === mov.parId);
  const candidatas = movs.filter(
    (mov) =>
      mov.tipo !== 'estorno' &&
      !estornadas.has(mov.id) &&
      pernasDe(mov).every(({ id }) => !conciliados.has(id)),
  );
  const mov = umDe(s, candidatas);
  if (mov === undefined) return;
  const data = emDezembro(s.entre(Number(mov.data.slice(-2)), DIAS));
  const par = mov.parId === null ? {} : { parId: randomUUID() };
  await lancar(
    livroDa(cena),
    ...pernasDe(mov).map((perna) => estornoDe(originalDe(perna), { data, ...par })),
  );
};

/** Uma importação perto do meio do mês, para sobrar dia fora do período. */
const importar: Passo = async ({ cena, s, bancos }) => {
  const linhas = vezes(s.entre(1, 3), () => ({
    centavos: BigInt(s.entre(1, 5_000)) * (s.chance(50) ? 1n : -1n),
    dia: s.entre(8, 20),
  }));
  return noExtrato(cena, linhas, s.um(bancos));
};

/** Uma ou duas movimentações livres da mesma conta, com uma linha nova que soma igual. */
const conciliarLivres: Passo = async ({ cena, s, bancos }, { movs, conciliados }) => {
  const contaId = s.um(bancos);
  const livres = movs.filter((mov) => mov.contaId === contaId && !conciliados.has(mov.id));
  const escolhidas = s.embaralhar(livres).slice(0, s.entre(1, 2));
  const centavos = escolhidas.reduce((total, mov) => total + mov.centavos, 0n);
  if (centavos === 0n) return;
  const linhas = await noExtrato(cena, [{ centavos, dia: s.entre(8, 20) }], contaId);
  await conciliar({ ...cena, contaId }, { linhas, movimentacoes: escolhidas.map(({ id }) => id) });
};

const soltar: Passo = async ({ cena, s }, { conciliacoes }) => {
  const uma = umDe(s, conciliacoes);
  if (uma !== undefined) await desfazerConciliacao(cena, uma.id);
};

/** Uma confirmada sem linha conciliada. */
const desfazerImportacao: Passo = async ({ cena, s }, { linhas, conciliados }) => {
  const presas = new Set(linhas.filter(({ id }) => conciliados.has(id)).map((linha) => linha.importacaoId));
  const soltas = linhas.filter(({ anulada, importacaoId }) => !anulada && !presas.has(importacaoId));
  const uma = umDe(s, soltas);
  if (uma !== undefined) await naSessao(cena, desfazendo(cena, uma.importacaoId));
};

const PASSOS: readonly (readonly [Passo, number])[] = [
  [lancarUma, 26],
  [transferir, 8],
  [estornar, 11],
  [importar, 5],
  [conciliarLivres, 14],
  [soltar, 5],
  [desfazerImportacao, 5],
];

/** A empresa com todos os passos dados, em ordem sorteada, e a terceira conta desativada no fim. */
export async function viver(app: Express, semente: number): Promise<Cena> {
  const cena = await novaCenaDeConciliacao(app);
  const { organizacaoId } = cena;
  const terceira = { organizacaoId, tipo: 'banco', bancoCodigo: '756', agencia: '1', conta: '44' };
  const bancos = [cena.contaId, cena.outraContaId, await inserirConta(terceira)] as const;
  const s = sorteioDe(semente);
  const rodada: Rodada = { cena, s, bancos, caixa: await inserirConta({ organizacaoId }) };
  const passos = PASSOS.flatMap(([passo, vezesDele]) => vezes(vezesDele, () => passo));
  for (const passo of s.embaralhar(passos)) await passo(rodada, await fotoDa(organizacaoId));
  await mudarConta(bancos[2], { ativo: false }, dono);
  return cena;
}
