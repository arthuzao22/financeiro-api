// S7.7c (QA) · cenários 30 a 36 do parecer que faltavam: o que o aceite deixa como estava, a sugestão que
// deixa de ser `alta` depois da tela, a diferença que se compensa entre dois pares, a chave que venceu, o
// que é de outra empresa e a página cheia. Dinheiro em centavos.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it } from 'vitest';
import type { ParSugerido } from '../../../domain/conciliacao/pares-da-sugestao.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { movimentacaoDe } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { lancar } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { centavosEm } from '../../baixas/__tests__/apoio-do-estorno.js';
import type { RecusaDaBaixa } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ativasNa,
  auditoriasDaConciliacao,
  avulsa,
  conteudoDa,
  linhas,
  recusadoSemGravar,
  resumo,
} from './apoio-da-conciliacao.js';
import {
  type Cena,
  noExtrato,
  novaCenaDeConciliacao,
  novaParcela,
  pagamento,
  pagina,
  PESSOA,
  sugeridas,
} from './apoio-das-sugestoes.js';
import {
  aceitar,
  aceitasDe,
  aceiteRecusado,
  altasDe,
  novosPares,
  paresDiretos,
  pedirAceite,
} from './apoio-do-aceite.js';
import { novaAppSemRls } from './app-sem-rls.js';
import { carregar, novaLinha, novaMovimentacao, vezes } from './carga-direta.js';

const app = novaApp();
const semRls = novaAppSemRls();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await semRls.banco.encerrar();
  await encerrarTudo();
  await encerrarPools();
});

const mudou = (...pares: readonly ParSugerido[]): RecusaDaBaixa => ({
  status: 422,
  codigo: 'sugestao_mudou',
  detalhes: { pares },
});

it('30, RN-19: -1.000,00, -12,90 e +77,50 aceitos sem mudar saldo, livro nem título', async () => {
  await linhas(cena, -100_000n, -1_290n, 7_750n);
  await pagamento(cena, 100_000n);
  await avulsa(cena, -1_290n);
  await avulsa(cena, 7_750n);
  await novaParcela(cena, { tipo: 'pagar', centavos: 45_000n, dia: 10 });
  const pares = altasDe((await pagina(cena)).dados);
  expect(pares).toHaveLength(3);

  const antes = await conteudoDa(cena.empresa);
  const saldo = await centavosEm(cena.contaId);
  expect(saldo).toBe(10_000_000n - 100_000n - 1_290n + 7_750n);
  const criadas = aceitasDe(await aceitar(cena, pares));
  expect(new Set(criadas.map(({ total }) => total))).toEqual(new Set(['-1000.00', '-12.90', '77.50']));
  expect(await conteudoDa(cena.empresa)).toEqual(antes);
  expect(await centavosEm(cena.contaId)).toBe(saldo);
  expect(await ativasNa(cena.empresa)).toBe(3);
  expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(3);
});

it('32: outra tarifa igual depois da tela: 422, e o par bom do lote também não entra', async () => {
  const pares = await novosPares(cena, -1_290n, -500n);
  const daTela = altasDe((await pagina(cena)).dados);
  expect(new Set(daTela)).toEqual(new Set(pares));
  await avulsa(cena, -1_290n);
  expect(await aceiteRecusado(cena, pares)).toEqual(mudou(...pares.slice(0, 1)));
});

it('RN-19: uma linha igual que ficou fora do lote também disputa: 422', async () => {
  const [pedida = ''] = await linhas(cena, -1_290n, -1_290n);
  const par = { linhaId: pedida, movimentacaoId: await avulsa(cena, -1_290n) };
  expect(await aceiteRecusado(cena, [par])).toEqual(mudou(par));
});

it('alta só por causa da descrição do extrato: 92 pontos, 72 sem o nome; o aceite a lê', async () => {
  const [comNome = '', semNome = ''] = await noExtrato(cena, [
    { centavos: -45_000n, dia: 11, descricao: `PIX ${PESSOA}` },
    { centavos: -46_000n, dia: 11 },
  ]);
  const par = { linhaId: comNome, movimentacaoId: await pagamento(cena, 45_000n) };
  const fraco = { linhaId: semNome, movimentacaoId: await pagamento(cena, 46_000n) };
  expect(await sugeridas(cena, comNome)).toEqual([[par.movimentacaoId, 92, 'alta']]);
  expect(await sugeridas(cena, semNome)).toEqual([[fraco.movimentacaoId, 72, 'media']]);
  expect(await aceiteRecusado(cena, [par, fraco])).toEqual(mudou(fraco));
  expect(aceitasDe(await aceitar(cena, [par]))).toHaveLength(1);
});

it('a tarifa igual lançada entre as duas transações não é vista: os dois passam', async () => {
  const pares = await novosPares(cena, -1_290n);
  const respostas = await emOrdem(
    travaDaConta(cena.contaId),
    async () => lancar(cena, { valor: '12.90', dataEfetiva: '2026-12-10' }),
    async () => aceitar(cena, pares),
  );
  expect(respostas.map(resumo)).toEqual(['201', '201']);
  expect(await ativasNa(cena.empresa)).toBe(1);
});

it('RN-20: dois pares trocados, em que a diferença de um compensa a do outro, são recusados', async () => {
  const [a, b] = await paresDiretos(cena, -100_000n, -100_250n);
  if (a === undefined || b === undefined) throw new Error('faltou par');
  const trocados = [
    { ...a, movimentacaoId: b.movimentacaoId },
    { ...b, movimentacaoId: a.movimentacaoId },
  ];
  expect(await aceiteRecusado(cena, trocados)).toEqual(mudou(...trocados));
});

it('RN-18: com a chave já apagada, repetir não duplica: 422 com todos os pares', async () => {
  const pares = await paresDiretos(cena, -310n, -320n);
  const chave = novaChave('aceite');
  aceitasDe(await aceitar(cena, pares, { chave }));
  const { rowCount } = await dono.query('delete from idempotencia where chave = $1', [chave]);
  expect(rowCount).toBe(1);
  expect(await aceiteRecusado(cena, pares, { chave })).toEqual(mudou(...pares));
  expect(await ativasNa(cena.empresa)).toBe(2);
});

it('RN-01: metade minha, metade de outra empresa ou conta: igual a um id que não existe', async () => {
  const [meu] = await paresDiretos(cena, -2_000n);
  const vizinha = await novaCenaDeConciliacao(app);
  const [dela] = await paresDiretos(vizinha, -2_000n);
  if (meu === undefined || dela === undefined) throw new Error('faltou par');
  const [linhaAoLado = ''] = await noExtrato(cena, [{ centavos: -2_000n }], cena.outraContaId);
  const casos = [
    { ...meu, movimentacaoId: randomUUID() },
    { ...meu, movimentacaoId: dela.movimentacaoId },
    { ...meu, movimentacaoId: await movimentacaoDe(cena, '-20.00', cena.outraContaId) },
    { ...meu, linhaId: randomUUID() },
    { ...meu, linhaId: dela.linhaId },
    { ...meu, linhaId: linhaAoLado },
  ];
  for (const alvo of [cena, { ...cena, app: semRls.app }]) {
    for (const par of casos) expect(await aceiteRecusado(alvo, [par])).toEqual(mudou(par));
  }
  const daConta = async (contaId: string): Promise<RecusaDaBaixa> =>
    recusadoSemGravar(cena, async () => pedirAceite(cena, { contaId, pares: [dela] }));
  expect(await daConta(vizinha.contaId)).toEqual(await daConta(randomUUID()));
  expect(await ativasNa(vizinha.empresa)).toBe(0);
});

it('uma página cheia: as 100 altas de uma vez, e a página seguinte fica vazia', async () => {
  const doValor = (i: number): { centavos: number } => ({ centavos: -(10_000 + i) });
  await carregar(cena, {
    linhas: vezes(100, (i) => novaLinha(doValor(i))),
    movimentacoes: vezes(100, (i) => novaMovimentacao(doValor(i))),
  });
  // A carga cria uma conciliação sem itens.
  const antes = await ativasNa(cena.empresa);
  const pares = altasDe((await pagina(cena, { limite: 100 })).dados);
  expect(pares).toHaveLength(100);
  const criadas = aceitasDe(await aceitar(cena, pares));
  expect(
    criadas.map(({ linhaIds, movimentacaoIds }) => ({
      linhaId: linhaIds.join(),
      movimentacaoId: movimentacaoIds.join(),
    })),
  ).toEqual(pares);
  expect(await ativasNa(cena.empresa)).toBe(antes + 100);
  expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(100);
  expect((await pagina(cena)).dados).toEqual([]);
});
