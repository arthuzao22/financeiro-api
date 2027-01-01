// S7.9c (QA) · GET /movimentacoes com situacaoConciliacao: páginas com datas empatadas, sozinho e com cada outro
// filtro, contra a referência; e a linha que muda de situação no meio da leitura.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SITUACOES_NA_CONCILIACAO } from '../../../domain/conciliacao/situacao-da-movimentacao.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { conciliar } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import {
  classificado,
  lancar,
  type NovoLancamento,
  transferencia,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { livroDa } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { ler, paginaDe, recusaDa } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { paginasDoLivro } from './apoio-das-contas-pendentes.js';
import { type Cena, emDezembro, noExtrato, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { vezes } from './carga-direta.js';
import { type Foto, fotoDa, julgar, type MovNaFoto } from './referencia-dos-pendentes.js';

const app = novaApp();
let cena: Cena;
let foto: Foto;
let conciliacaoId: string;
let conciliadas: readonly string[];
const descricoes = new Map<string, string>();

/** O extrato vai do dia 9 ao 11: o 15 fica de fora. */
const DIAS = [9, 10, 11, 15];
const MODELOS: readonly NovoLancamento[] = [
  { tipo: 'tarifa', sentido: 'saida', descricao: 'Cesta mensal' },
  { tipo: 'tarifa', sentido: 'saida', descricao: 'Cesta de serviços', origem: 'conciliacao' },
  { tipo: 'rendimento', sentido: 'entrada', descricao: 'Rendimento de 100% do CDI' },
  { tipo: 'ajuste_saldo', sentido: 'entrada', descricao: 'Cesta acertada' },
];

/** Três de cada modelo e uma transferência entre as duas contas, por dia. */
function lancamentosDo(dia: number): NovoLancamento[] {
  const data = emDezembro(dia);
  const avulsas = [cena.contaId, cena.outraContaId].flatMap((contaId) =>
    MODELOS.flatMap((modelo) => vezes(3, () => classificado({ ...modelo, id: randomUUID(), contaId, data }))),
  );
  const pernas = transferencia(livroDa(cena)).map((perna) => ({ ...perna, data, descricao: 'Reforço' }));
  return [...avulsas, ...pernas];
}

beforeAll(async () => {
  cena = await novaCenaDeConciliacao(app);
  const lancamentos = DIAS.flatMap(lancamentosDo);
  await lancar(livroDa(cena), ...lancamentos);
  for (const { id = '', descricao = '' } of lancamentos) descricoes.set(id, descricao);
  const doExtrato = await noExtrato(cena, [
    { centavos: -1n, dia: 9 },
    { centavos: -2_000n, dia: 11 },
  ]);
  conciliadas = lancamentos
    .filter(({ tipo, origem, contaId, data }) => {
      return tipo === 'tarifa' && origem === undefined && contaId === cena.contaId && data === emDezembro(10);
    })
    .map(({ id = '' }) => id)
    .slice(0, 2);
  conciliacaoId = await conciliar(cena, { linhas: doExtrato.slice(1), movimentacoes: conciliadas });
  foto = await fotoDa(cena.empresa);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Passa = (mov: MovNaFoto) => boolean;

/** Da mais nova para a mais antiga, por data e id. */
const esperadas = (situacao: string, passa: Passa): string[] =>
  foto.movs
    .filter((mov) => julgar(foto, mov).situacao === situacao && passa(mov))
    .sort((a, b) => (`${a.data}${a.id}` < `${b.data}${b.id}` ? 1 : -1))
    .map(({ id }) => id);

const paginas = async (consulta: object, limite: number): Promise<string[][]> =>
  (await paginasDoLivro(async (pagina) => paginaDe(cena, { ...consulta, ...pagina }), limite)).map((pagina) =>
    pagina.map(({ id }) => id),
  );

const com =
  (texto: string): Passa =>
  ({ id }) =>
    (descricoes.get(id) ?? '').toLowerCase().includes(texto);

/** O filtro, montado depois da cena, e quem passa por ele. */
const CASOS: readonly (readonly [string, () => object, Passa])[] = [
  ['nenhum', () => ({}), () => true],
  ['contaId', () => ({ contaId: cena.contaId }), ({ contaId }) => contaId === cena.contaId],
  ['a outra conta', () => ({ contaId: cena.outraContaId }), ({ contaId }) => contaId === cena.outraContaId],
  ['tipo', () => ({ tipo: 'tarifa' }), ({ tipo }) => tipo === 'tarifa'],
  ['sentido', () => ({ sentido: 'entrada' }), ({ sentido }) => sentido === 'entrada'],
  ['origem', () => ({ origem: 'conciliacao' }), ({ origem }) => origem === 'conciliacao'],
  ['início', () => ({ inicio: emDezembro(10) }), ({ data }) => data >= emDezembro(10)],
  ['fim', () => ({ fim: emDezembro(10) }), ({ data }) => data <= emDezembro(10)],
  ['busca', () => ({ busca: 'CESTA' }), com('cesta')],
  ['busca com curinga', () => ({ busca: '100%' }), com('100%')],
  [
    'todos juntos',
    () => ({
      contaId: cena.contaId,
      tipo: 'tarifa',
      sentido: 'saida',
      origem: 'manual',
      inicio: emDezembro(9),
      fim: emDezembro(10),
      busca: 'mensal',
    }),
    (mov) =>
      mov.contaId === cena.contaId &&
      mov.data <= emDezembro(10) &&
      mov.origem === 'manual' &&
      com('mensal')(mov),
  ],
];

it.each(CASOS)('com %s: cada situação em páginas, sem repetir nem pular', async (_nome, filtro, passa) => {
  expect(esperadas('pendente', passa).length, 'o caso prova algo').toBeGreaterThan(1);
  for (const situacaoConciliacao of SITUACOES_NA_CONCILIACAO) {
    const todas = esperadas(situacaoConciliacao, passa);
    for (const limite of [4, 200]) {
      const lidas = await paginas({ ...filtro(), situacaoConciliacao }, limite);
      expect(lidas.flat(), `${situacaoConciliacao}, ${String(limite)}`).toEqual(todas);
      expect(lidas, 'cheias até a última').toHaveLength(Math.max(1, Math.ceil(todas.length / limite)));
    }
  }
});

it('uma por página, com dez no mesmo dia', async () => {
  const doDia: Passa = ({ data, contaId }) => data === emDezembro(11) && contaId === cena.contaId;
  const todas = esperadas('pendente', doDia);
  expect(todas).toHaveLength(10);
  const dia = { inicio: emDezembro(11), fim: emDezembro(11), contaId: cena.contaId };
  expect(await paginas({ ...dia, situacaoConciliacao: 'pendente' }, 1)).toEqual(todas.map((id) => [id]));
});

it('com conciliacaoId: a conciliada traz as dela, em páginas; as outras situações, nenhuma', async () => {
  const dela: Passa = ({ id }) => conciliadas.includes(id);
  const todas = esperadas('conciliada', dela);
  expect(todas).toHaveLength(2);
  const filtro = { conciliacaoId, situacaoConciliacao: 'conciliada' };
  expect(await paginas(filtro, 1)).toEqual(todas.map((id) => [id]));
  expect(await paginas({ ...filtro, tipo: 'rendimento' }, 1)).toEqual([[]]);
  expect(await paginas({ ...filtro, contaId: cena.outraContaId }, 1)).toEqual([[]]);
  for (const situacaoConciliacao of ['pendente', 'sem_extrato', 'nao_precisa']) {
    expect(await paginas({ conciliacaoId, situacaoConciliacao }, 1), situacaoConciliacao).toEqual([[]]);
  }
  expect(await paginas({ conciliacaoId: randomUUID(), situacaoConciliacao: 'conciliada' }, 1)).toEqual([[]]);
});

it('a que sai de pendente no meio da leitura não faz a página seguinte repetir nem pular as outras', async () => {
  const outra = await novaCenaDeConciliacao(app);
  const iguais = vezes(5, () => classificado({ id: randomUUID(), data: emDezembro(10) }));
  await lancar(livroDa(outra), ...iguais);
  const linhas = await noExtrato(outra, [{ centavos: -1_000n }]);
  const filtro = { situacaoConciliacao: 'pendente', limite: 2 };
  const ordem = iguais.map(({ id = '' }) => id).sort((a, b) => (a < b ? 1 : -1));
  const primeira = await paginaDe(outra, filtro);
  expect(primeira.dados.map(({ id }) => id)).toEqual(ordem.slice(0, 2));

  // A última lida, que está no cursor, e a próxima.
  const [, noCursor = '', proxima = ''] = ordem;
  await conciliar(outra, { linhas, movimentacoes: [noCursor] });
  const segunda = await paginaDe(outra, { ...filtro, cursor: primeira.meta.proximoCursor });
  expect(segunda.dados.map(({ id }) => id)).toEqual(ordem.slice(2, 4));
  await conciliar(outra, {
    linhas: await noExtrato(outra, [{ centavos: -1_000n }]),
    movimentacoes: [proxima],
  });
  const terceira = await paginaDe(outra, { ...filtro, cursor: segunda.meta.proximoCursor });
  expect(terceira.dados.map(({ id }) => id)).toEqual(ordem.slice(4));
  expect(terceira.meta.proximoCursor).toBeNull();
});

it('400: situação que não existe, a da linha do extrato e vazia', async () => {
  for (const situacaoConciliacao of ['anulada', 'PENDENTE', '']) {
    const resposta = await ler(cena, { caminho: '/movimentacoes', consulta: { situacaoConciliacao } });
    expect(recusaDa(resposta), situacaoConciliacao).toBe('400 validacao');
  }
});
