// S4.4 · GET /titulos/totais (D53 h) no Postgres real: a tabela de totais do finance-analyst em
// centavos exatos (base T1–T6, hoje qua 10/03/2027 em São Paulo), identidade, soma das páginas =
// totais e as bordas 0,01 · 33,33/33,34 · dois de 9.999.999.999.999,99.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { TotaisDosTitulosSchema } from '../openapi/titulos.respostas.js';
import {
  type Base,
  consultaEm,
  type Consulta,
  empresaDeConsulta,
  gravarTitulo,
  HOJE_DA_BASE,
  montarBase,
  type Relogio,
  todosOsTitulos,
  totais,
  totaisEm,
  ZERADO,
} from './apoio-de-consultas.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { ListarTitulosValidator } from '../validators/listar-titulos.validator.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

let base: Base & { readonly b: Relogio['e'] };
let a: Relogio;

beforeAll(async () => {
  base = await montarBase();
  a = { e: base.e, agora: HOJE_DA_BASE };
});

const PAGAR_PADRAO = totais(3, ['1600.00', '510.00', '1090.00', '1023.33']);
const RECEBER_PADRAO = totais(2, ['1500.01', '250.00', '1250.01', '500.01']);

describe('Totais da base T1–T6 (D53 h, RN-01: obrigação, não caixa)', () => {
  it.each<[string, Consulta, object, object]>([
    ['sem filtro (nao_cancelados)', {}, PAGAR_PADRAO, RECEBER_PADRAO],
    [
      'situacao=todos (cancelado soma valorTotal, saldo 0)',
      { situacao: 'todos' },
      totais(4, ['1800.00', '510.00', '1090.00', '1023.33']),
      RECEBER_PADRAO,
    ],
    ['situacao=cancelado', { situacao: 'cancelado' }, totais(1, ['200.00', '0.00', '0.00', '0.00']), ZERADO],
    [
      'situacao=liquidado',
      { situacao: 'liquidado' },
      totais(1, ['500.00', '500.00', '0.00', '0.00']),
      ZERADO,
    ],
    ['tipo=receber', { tipo: 'receber' }, ZERADO, RECEBER_PADRAO],
    [
      'D53 c: vencidos=true',
      { vencidos: 'true' },
      totais(2, ['1100.00', '10.00', '1090.00', '1023.33']),
      RECEBER_PADRAO,
    ],
    [
      'D53 c: vencidos=false (inclui liquidados)',
      { vencidos: 'false' },
      totais(1, ['500.00', '500.00', '0.00', '0.00']),
      ZERADO,
    ],
    [
      'D53 c: vencidos=false&situacao=todos',
      { vencidos: 'false', situacao: 'todos' },
      totais(2, ['700.00', '500.00', '0.00', '0.00']),
      ZERADO,
    ],
    [
      'D53 d: vencimento 10/03 → o título T2 inteiro (saldoVencido 23,33: só a parcela de 09/03)',
      { vencimentoDe: '2027-03-10', vencimentoAte: '2027-03-10' },
      totais(1, ['100.00', '10.00', '90.00', '23.33']),
      ZERADO,
    ],
    [
      'D53 d: vencimento 01/03 com situacao=todos (cancelado entra pela parcela cancelada)',
      { vencimentoDe: '2027-03-01', vencimentoAte: '2027-03-01', situacao: 'todos' },
      totais(2, ['700.00', '500.00', '0.00', '0.00']),
      totais(1, ['1500.00', '250.00', '1250.00', '500.00']),
    ],
  ])('%s', async (...[, consulta, pagar, receber]) => {
    const dados = TotaisDosTitulosSchema.strict().parse(await totaisEm(a, consulta));
    expect(dados).toEqual({ pagar, receber });
  });

  it('isolamento: empresa B (com título igual ao T1) não entra nos totais de A, nem A nos de B', async () => {
    expect(await totaisEm(a)).toEqual({ pagar: PAGAR_PADRAO, receber: RECEBER_PADRAO });
    expect(await totaisEm({ e: base.b, agora: HOJE_DA_BASE })).toEqual({
      pagar: totais(1, ['1000.00', '0.00', '1000.00', '1000.00']),
      receber: ZERADO,
    });
  });
});

function centavos(valor: string): bigint {
  return Dinheiro.deTexto(valor).centavos;
}

describe('Identidade dos totais (parecer do finance-analyst)', () => {
  it('sem cancelados: valorTotal = valorBaixado + saldo, nos dois tipos', async () => {
    const dados = await totaisEm(a);
    for (const tipo of [dados.pagar, dados.receber]) {
      expect(centavos(tipo.valorTotal)).toBe(centavos(tipo.valorBaixado) + centavos(tipo.saldo));
    }
  });

  it('com situacao=todos: valorTotal = valorBaixado + saldo + soma dos cancelados', async () => {
    const todos = await totaisEm(a, { situacao: 'todos' });
    const cancelados = await totaisEm(a, { situacao: 'cancelado' });
    expect(centavos(todos.pagar.valorTotal)).toBe(
      centavos(todos.pagar.valorBaixado) +
        centavos(todos.pagar.saldo) +
        centavos(cancelados.pagar.valorTotal),
    );
  });
});

describe('Soma das páginas = totais (D53 h)', () => {
  it.each<[string, Consulta]>([
    ['sem filtro', {}],
    ['situacao=todos', { situacao: 'todos' }],
    ['vencidos=true', { vencidos: 'true' }],
  ])('limite 2, %s: Σ valorTotal, valorBaixado e saldo por tipo = /totais', async (_caso, consulta) => {
    const lista = await todosOsTitulos(a, { ...consulta, limite: '2' });
    const dados = await totaisEm(a, consulta);
    for (const tipo of ['pagar', 'receber'] as const) {
      const doTipo = lista.filter((titulo) => titulo.tipo === tipo);
      const soma = (campo: 'valorTotal' | 'valorBaixado' | 'saldo'): bigint =>
        doTipo.reduce((total, titulo) => total + centavos(titulo[campo]), 0n);
      expect(doTipo).toHaveLength(dados[tipo].quantidade);
      expect([soma('valorTotal'), soma('valorBaixado'), soma('saldo')]).toEqual([
        centavos(dados[tipo].valorTotal),
        centavos(dados[tipo].valorBaixado),
        centavos(dados[tipo].saldo),
      ]);
    }
  });

  it('a primeira página de limite 2 tem próximo cursor (a soma atravessou páginas)', async () => {
    const pagina = await consultaEm(HOJE_DA_BASE).listar(
      a.e.ator,
      new ListarTitulosValidator().validar({ limite: '2' }),
    );
    expect(pagina.itens).toHaveLength(2);
    expect(pagina.proximoCursor).not.toBeNull();
  });
});

describe('Bordas de dinheiro (RN-06: centavos exatos)', () => {
  it('só T5 (0,01 vencido ontem) → receber {1, 0.01, 0.00, 0.01, 0.01}', async () => {
    const e = await empresaDeConsulta();
    await gravarTitulo(e, { tipo: 'receber', parcelas: [{ valor: '0.01', vencimento: '2027-03-09' }] });
    expect(await totaisEm({ e, agora: HOJE_DA_BASE })).toEqual({
      pagar: ZERADO,
      receber: totais(1, ['0.01', '0.00', '0.01', '0.01']),
    });
  });

  it('três receber 33,33 · 33,33 · 33,34 a vencer em 20/03 → {3, 100.00, 0.00, 100.00, 0.00}', async () => {
    const e = await empresaDeConsulta();
    for (const valor of ['33.33', '33.33', '33.34']) {
      await gravarTitulo(e, { tipo: 'receber', parcelas: [{ valor, vencimento: '2027-03-20' }] });
    }
    expect((await totaisEm({ e, agora: HOJE_DA_BASE })).receber).toEqual(
      totais(3, ['100.00', '0.00', '100.00', '0.00']),
    );
  });

  it('dois pagar de 9.999.999.999.999,99 → soma de 14 dígitos sem perder centavo', async () => {
    const e = await empresaDeConsulta();
    for (let i = 0; i < 2; i += 1) {
      await gravarTitulo(e, { parcelas: [{ valor: '9999999999999.99', vencimento: '2027-03-20' }] });
    }
    const dados = TotaisDosTitulosSchema.strict().parse(await totaisEm({ e, agora: HOJE_DA_BASE }));
    expect(dados.pagar).toEqual(totais(2, ['19999999999999.98', '0.00', '19999999999999.98', '0.00']));
  });

  it('idem com baixa parcial de 0,01 num deles → baixado 0.01, saldo 19999999999999.97', async () => {
    const e = await empresaDeConsulta();
    await gravarTitulo(e, { parcelas: [{ valor: '9999999999999.99', vencimento: '2027-03-20' }] });
    await gravarTitulo(e, {
      parcelas: [{ valor: '9999999999999.99', vencimento: '2027-03-20', baixado: '0.01' }],
    });
    expect((await totaisEm({ e, agora: HOJE_DA_BASE })).pagar).toEqual(
      totais(2, ['19999999999999.98', '0.01', '19999999999999.97', '0.00']),
    );
  });
});
