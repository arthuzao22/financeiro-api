// S7.9b (QA) · GET /extratos: a vida de uma linha vista pela rota, do arquivo importado ao reimportado; conciliação
// de um para muitos e de muitos para um; conta inativa e conta de caixa. Dinheiro em centavos.
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { dono, encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { mudarConta } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import {
  type Bancada,
  confirmarOk,
  desfazerOk as desfazerImportacaoOk,
  encerrarBancadas,
  importar,
  novaBancada,
  ofx,
} from '../../extratos/__tests__/apoio-das-importacoes.js';
import { linhasDe } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import {
  avulsa,
  avulsas,
  conciliar,
  conciliarOk,
  desfazerOk,
  linhas,
  pedirDesfazer,
  resumo,
} from './apoio-da-conciliacao.js';
import { criarPelaLinha } from './apoio-da-criacao.js';
import { idsDoExtrato, linhasDoExtrato, paginasDoExtrato, resumida } from './apoio-da-listagem.js';
import {
  type Cena,
  emDezembro,
  noExtrato,
  novaCenaDeConciliacao,
  novaParcela,
} from './apoio-das-sugestoes.js';

let bancada: Bancada;
let cena: Cena & Bancada;

beforeAll(() => {
  bancada = novaBancada();
});
beforeEach(async () => {
  cena = { ...(await novaCenaDeConciliacao(bancada.app)), ...bancada };
  await mudarConta(cena.contaId, { banco_codigo: '999', agencia: '0001', conta: '12345-6' }, dono);
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const LIVRE = ['conciliar', 'criar_movimentacao'];

it('a linha do arquivo: pendente, conciliada, pendente de novo, anulada; reimportada, não vem em dobro', async () => {
  const texto = ofx([
    { valor: -1_290n, fitid: 'V1', memo: 'TARIFA' },
    { valor: 50_000n, fitid: 'V2', memo: 'PIX', data: '20261209' },
  ]);
  const importacaoId = await importar(cena, texto);
  expect(await idsDoExtrato(cena), 'a prévia ainda não é extrato').toEqual([]);
  await confirmarOk(cena, importacaoId);
  const pendentes = await linhasDoExtrato(cena);
  const [tarifa = '', pix = ''] = pendentes.map(({ id }) => id);
  expect(pendentes).toEqual([
    expect.objectContaining({ importacaoId, data: '2026-12-10', valor: '-12.90', descricao: 'TARIFA' }),
    expect.objectContaining({ importacaoId, data: '2026-12-09', valor: '500.00', descricao: 'PIX' }),
  ]);
  expect(pendentes.map((l) => [l.situacao, l.conciliacao, l.acoesPermitidas])).toEqual([
    ['pendente', null, LIVRE],
    ['pendente', null, LIVRE],
  ]);

  const { id } = await conciliarOk(cena, { linhas: [tarifa], movs: [await avulsa(cena, -1_290n)] });
  expect((await linhasDoExtrato(cena)).map(resumida)).toEqual([
    [tarifa, 'conciliada', id, 1, 1],
    [pix, 'pendente', null, 0, 0],
  ]);
  expect(await idsDoExtrato(cena, { situacao: 'pendente' })).toEqual([pix]);

  await desfazerOk(cena, id);
  expect(await linhasDoExtrato(cena), 'como antes de conciliar').toEqual(pendentes);
  expect(await idsDoExtrato(cena, { situacao: 'conciliada' })).toEqual([]);

  await desfazerImportacaoOk(cena, importacaoId);
  for (const consulta of [{}, { situacao: 'pendente' }, { situacao: 'conciliada' }]) {
    expect(await idsDoExtrato(cena, consulta), JSON.stringify(consulta)).toEqual([]);
  }
  const anuladas = pendentes.map((l) => ({ ...l, situacao: 'anulada', acoesPermitidas: [] }));
  expect(await linhasDoExtrato(cena, { situacao: 'anulada' })).toEqual(anuladas);

  const segunda = await importar(cena, texto);
  await confirmarOk(cena, segunda);
  const novas = await linhasDoExtrato(cena);
  expect(novas.map(({ valor, importacaoId: de }) => [valor, de])).toEqual([
    ['-12.90', segunda],
    ['500.00', segunda],
  ]);
  expect(await linhasDoExtrato(cena, { situacao: 'pendente' })).toEqual(novas);
  expect(await linhasDoExtrato(cena, { situacao: 'anulada' }), 'as antigas ficam').toEqual(anuladas);
});

it('RN-20: +97,10 do recebimento de 100,00 com a tarifa de 2,90: uma linha, duas movimentações', async () => {
  const titulo = await novaParcela(cena, { tipo: 'receber', centavos: 10_000n, dia: 10 });
  const { baixa } = await pagarOk(cena, titulo, {
    contaId: cena.contaId,
    valorPago: '100.00',
    dataEfetiva: emDezembro(10),
  });
  const movs = [baixa.id, await avulsa(cena, -290n)];
  await avulsa(cena, -290n);
  const [linha = ''] = await linhas(cena, 9_710n);
  const { id: conciliacaoId } = await conciliarOk(cena, { linhas: [linha], movs });

  expect((await linhasDoExtrato(cena)).map((l) => [...resumida(l), l.valor])).toEqual([
    [linha, 'conciliada', conciliacaoId, 1, 2, '97.10'],
  ]);
  const doLivro = await linhasDe(cena, { conciliacaoId });
  expect(doLivro.map(({ id }) => id).sort()).toEqual([...movs].sort());
  expect(doLivro.map(({ valor }) => valor).sort()).toEqual(['100.00', '2.90']);
  await desfazerOk(cena, conciliacaoId);
  expect(await linhasDe(cena, { conciliacaoId })).toEqual([]);
});

it('duas linhas da mesma conciliação em páginas diferentes: cada uma conta as duas', async () => {
  const [nova = '', meio = '', velha = ''] = await noExtrato(cena, [
    { centavos: -300n, dia: 12 },
    { centavos: -999n, dia: 11 },
    { centavos: -700n, dia: 10 },
  ]);
  const movs = await avulsas(cena, -400n, -350n, -250n);
  const { id } = await conciliarOk(cena, { linhas: [nova, velha], movs });
  const paginas = await paginasDoExtrato(cena, 1);
  expect(paginas.map((pagina) => pagina.map(resumida))).toEqual([
    [[nova, 'conciliada', id, 2, 3]],
    [[meio, 'pendente', null, 0, 0]],
    [[velha, 'conciliada', id, 2, 3]],
  ]);
  const doLivro = (await linhasDe(cena, { conciliacaoId: id })).map((m) => m.id);
  expect(doLivro.sort()).toEqual([...movs].sort());
});

it('D102, conta inativa: 200 com as ações de sempre; o POST recusa conciliar e criar, e aceita desfazer', async () => {
  const [pendente = '', conciliada = ''] = await noExtrato(cena, [
    { centavos: -300n, dia: 12 },
    { centavos: -700n, dia: 11 },
  ]);
  const [livre = '', usada = ''] = await avulsas(cena, -300n, -700n);
  const { id } = await conciliarOk(cena, { linhas: [conciliada], movs: [usada] });
  const antes = await linhasDoExtrato(cena);
  await mudarConta(cena.contaId, { ativo: false }, dono);

  expect(await linhasDoExtrato(cena)).toEqual(antes);
  expect(antes.map((l) => [l.id, l.acoesPermitidas, l.conciliacao?.acoesPermitidas])).toEqual([
    [pendente, LIVRE, undefined],
    [conciliada, [], ['desfazer']],
  ]);
  expect(resumo(await conciliar(cena, { linhas: [pendente], movs: [livre] }))).toBe('422 conta_inativa');
  expect(resumo(await criarPelaLinha(cena, pendente))).toBe('422 conta_inativa');
  expect(resumo(await pedirDesfazer(cena, id))).toBe('200');
});

it('conta de caixa, que não importa extrato: 200 e lista vazia em toda situação', async () => {
  const contaId = await inserirConta({ organizacaoId: cena.empresa, tipo: 'caixa' });
  await linhas(cena, -300n);
  for (const situacao of [undefined, 'pendente', 'conciliada', 'anulada']) {
    expect(await idsDoExtrato({ ...cena, contaId }, { situacao }), String(situacao)).toEqual([]);
  }
});
