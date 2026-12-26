// S6.6c, S6.6d (QA) · POST /baixas: a conta e o arquivo que não servem, o aviso de cadastro alterado, o limite de
// escritas e o corpo malformado (D79, D82 b a e, h). Toda recusa prova que nada mudou na empresa.
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { arquivoNa } from '../../titulos/__tests__/apoio-de-documentos.js';
import {
  auditadasEm,
  baixarOk,
  baixarVarias,
  corpoDaMultipla,
  multiplaRecusada,
} from './apoio-da-baixa-multipla.js';
import { aprovado, novaMesa, trocarPix } from './apoio-do-cadastro-alterado.js';
import { comprovanteNa, FANTASMA, resultado } from './apoio-do-comprovante.js';
import { pagando, parcelaDe } from './apoio-do-lote.js';
import { aprovadoPelaRota } from './apoio-do-pedido-de-excesso.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  gravadoNa,
  novaConta,
  novoTitulo,
  pagar,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();
const ESCRITAS_POR_MINUTO = 30;
let cena: CenaDePagamento;
let alheia: CenaDePagamento;
let t1: TituloDaCena;
let t2: TituloDaCena;

/** Ninguém paga estes títulos: servem a todos os casos. */
beforeAll(async () => {
  [cena, alheia] = [await cenaDePagamento({}, app), await cenaDePagamento({}, app)];
  [t1, t2] = [await novoTitulo(cena), await novoTitulo(cena)];
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const osDois = (mudancas: object = {}): object =>
  corpoDaMultipla(cena, [pagando(t1, 0, [100_000n]), pagando(t2, 0, [100_000n])], mudancas);

describe('a conta que não serve: recusa direta, com o detalhe da baixa simples', () => {
  it('saldo que não cabe, antes do corte, de outra empresa e inexistente', async () => {
    const cheia = await novaConta(cena.empresa, '-9999999999999.00');
    const nova = await novaConta(cena.empresa, '0.00');
    await dono.query(`update contas_financeiras set data_saldo_inicial = '2026-12-10' where id = $1`, [nova]);
    const casos: readonly [object, string, object][] = [
      [{ contaId: cheia }, 'saldo_fora_do_limite', {}],
      [{ contaId: nova }, 'movimentacao_antes_do_corte', { contaId: nova, dataSaldoInicial: '2026-12-10' }],
      [{ contaId: alheia.contaId }, 'conta_inexistente', { contaId: alheia.contaId }],
      [{ contaId: FANTASMA }, 'conta_inexistente', { contaId: FANTASMA }],
    ];
    const antes = await gravadoNa(alheia);
    for (const [mudancas, codigo, detalhes] of casos) {
      expect(await multiplaRecusada(cena, osDois(mudancas))).toEqual({ status: 422, codigo, detalhes });
    }
    expect(await gravadoNa(alheia)).toEqual(antes);
  });
});

describe('D82 h: o arquivo que não serve recusa a baixa inteira, direto', () => {
  it('não confirmado, de outra categoria, de outra empresa e inexistente', async () => {
    const deFora = await comprovanteNa(alheia);
    const pendente = await arquivoNa(cena.empresa, { categoria: 'anexo_baixa', confirmado: false });
    const casos: readonly [string, string, object][] = [
      [pendente, 'arquivo_nao_confirmado', {}],
      [await arquivoNa(cena.empresa), 'arquivo_de_outra_categoria', { esperada: 'anexo_baixa' }],
      [deFora, 'arquivo_inexistente', {}],
      [FANTASMA, 'arquivo_inexistente', {}],
    ];
    for (const [arquivoId, codigo, extra] of casos) {
      const recusa = await multiplaRecusada(cena, osDois({ comprovanteArquivoId: arquivoId }));
      expect(recusa).toEqual({ status: 422, codigo, detalhes: { arquivoId, ...extra } });
    }
  });
});

it('D79: cadastroAlterado é por título, na resposta, na repetição e na auditoria de cada parcela', async () => {
  const mesa = await novaMesa(app);
  const mudado = await aprovado(mesa);
  await trocarPix(mesa);
  const depois = await aprovadoPelaRota(mesa, { valores: [510_000n], por: mesa.por });
  const itens = [
    pagando(depois, 0, [510_000n]),
    pagando(mudado, 0, [300_000n]),
    pagando(mudado, 1, [100_000n]),
  ];
  const { baixa, titulos } = await baixarOk(mesa, itens);
  expect(titulos).toMatchObject([
    { id: depois.tituloId, status: 'liquidado', cadastroAlterado: false },
    { id: mudado.tituloId, status: 'aberto', cadastroAlterado: true },
  ]);
  const avisos = (await auditadasEm(baixa.id)).map(({ cadastroAlterado }) => cadastroAlterado);
  expect(avisos).toEqual([false, true, true]);
});

it('o limite de escritas conta 1 por pedido, com qualquer número de títulos, e é o da baixa simples', async () => {
  const sala = await cenaDePagamento({}, app);
  const titulos = [await novoTitulo(sala), await novoTitulo(sala), await novoTitulo(sala)];
  const velhos = titulos.map((titulo) => pagando({ ...titulo, versao: 99 }, 0, [100_000n]));
  const corpo = corpoDaMultipla(sala, velhos);
  const vistos: string[] = [];
  for (let n = 0; n < ESCRITAS_POR_MINUTO; n += 1) vistos.push(resultado(await baixarVarias(sala, corpo)));
  expect(new Set(vistos)).toEqual(new Set(['422 lote_recusado']));
  expect(await multiplaRecusada(sala, corpo)).toMatchObject({ status: 429, codigo: 'limite_excedido' });
  const [titulo] = titulos;
  if (titulo === undefined) throw new Error('sem título');
  const daSimples = await pagar(sala, { titulo, corpo: { valorPago: '1.00' } });
  expect(resultado(daSimples)).toBe('429 limite_excedido');
});

/** O corpo como veio, sem passar por objeto. */
async function cru(corpo: string): Promise<Response> {
  return request(app)
    .post('/api/v1/baixas')
    .set('Cookie', `sid=${cena.sessao.sid}`)
    .set('X-CSRF-Token', cena.sessao.csrf)
    .set('Idempotency-Key', novaChave('multipla'))
    .set('Content-Type', 'application/json')
    .send(corpo);
}

describe('400: o corpo malformado nunca é 500', () => {
  /** O limite de escritas é por app: estes só recebem corpo ruim. */
  const apps = [{ app: novaApp() }, { app: novaApp() }];
  const MAXIMO = '9999999999999.99';
  const parcelaBoa = (): object => ({ parcelaId: parcelaDe(t1, 0), valorPago: '1000.00' });
  const comParcela = (mudancas: object): object => ({
    titulos: [{ tituloId: t1.tituloId, versao: 2, parcelas: [{ ...parcelaBoa(), ...mudancas }] }],
  });
  const comTitulo = (mudancas: object): object => ({
    titulos: [{ tituloId: t1.tituloId, versao: 2, parcelas: [parcelaBoa()], ...mudancas }],
  });

  it('cada nível do corpo com o tipo, o formato ou o tamanho errado', async () => {
    const dobrado = { ...parcelaBoa(), valorPago: MAXIMO };
    const outra = { ...dobrado, parcelaId: parcelaDe(t2, 0) };
    const caixaAlta = { parcelaId: parcelaDe(t1, 0).toUpperCase(), valorPago: '1000.00' };
    const ruins: readonly [string, object][] = [
      ['titulos nulo', { titulos: null }],
      ['titulos objeto', { titulos: { 0: {} } }],
      ['titulos vazio', { titulos: [] }],
      ['título nulo', { titulos: [null] }],
      ['título texto', { titulos: [t1.tituloId] }],
      ['título vazio', { titulos: [{}] }],
      ['campo a mais no título', comTitulo({ pessoaId: FANTASMA })],
      ['tituloId não é UUID', comTitulo({ tituloId: 'abc' })],
      ['versão em texto', comTitulo({ versao: '2' })],
      ['versão quebrada', comTitulo({ versao: 2.5 })],
      ['sem versão', comTitulo({ versao: undefined })],
      ['parcelas nulo', comTitulo({ parcelas: null })],
      ['parcela nula', comTitulo({ parcelas: [null] })],
      ['parcela em lista', comTitulo({ parcelas: [[parcelaBoa()]] })],
      ['campo a mais na parcela', comParcela({ principal: '1000.00' })],
      ['valor número', comParcela({ valorPago: 1000 })],
      ['valor com expoente', comParcela({ valorPago: '1e3' })],
      ['valor negativo', comParcela({ valorPago: '-1000.00' })],
      ['valor zero', comParcela({ valorPago: '0.00' })],
      ['multa negativa', comParcela({ multa: '-0.01' })],
      ['juros nulo', comParcela({ juros: null })],
      ['desconto em lista', comParcela({ desconto: ['1.00'] })],
      ['a mesma parcela em maiúsculas', comTitulo({ parcelas: [parcelaBoa(), caixaAlta] })],
      ['soma maior que o banco guarda', { ...comTitulo({ parcelas: [dobrado, outra] }), valorTotal: MAXIMO }],
      ['total número', { valorTotal: 2000 }],
      ['total negativo', { valorTotal: '-2000.00' }],
      ['total acima do banco', { valorTotal: '19999999999999.98' }],
      ['sem total', { valorTotal: undefined }],
      ['data que não existe', { dataEfetiva: '2026-02-29' }],
      ['data com hora', { dataEfetiva: '2026-12-09T00:00:00Z' }],
      ['conta que não é UUID', { contaId: 'x' }],
      ['descrição com nulo', { descricao: 'a\u0000b' }],
      ['descrição vazia', { descricao: '' }],
      ['descrição enorme', { descricao: 'x'.repeat(5000) }],
      ['comprovante nulo', { comprovanteArquivoId: null }],
      ['campo a mais', { organizacaoId: cena.empresa }],
      ['vários erros de uma vez', { ...comParcela({ valorPago: 'x' }), valorTotal: 'y', contaId: 1 }],
    ];
    const antes = await gravadoNa(cena);
    const vistos: [string, string][] = [];
    for (const [n, [caso, mudancas]] of ruins.entries()) {
      const { app: daVez } = apps[Math.floor(n / ESCRITAS_POR_MINUTO)] ?? cena;
      vistos.push([caso, resultado(await baixarVarias({ ...cena, app: daVez }, osDois(mudancas)))]);
    }
    expect(vistos.filter(([, codigo]) => codigo !== '400 validacao')).toEqual([]);
    expect(await gravadoNa(cena)).toEqual(antes);
  });

  it('nem o que não é um objeto JSON', async () => {
    const antes = await gravadoNa(cena);
    const vistos: string[] = [];
    const semTitulos = JSON.stringify(osDois()).slice(0, -1);
    for (const corpo of ['', '{', semTitulos, '[]', 'null', '"x"', '1', '{"__proto__": {"titulos": []}}']) {
      const { status } = await cru(corpo);
      vistos.push(`${corpo.slice(0, 20)} → ${String(status)}`);
    }
    expect(vistos.filter((visto) => !visto.endsWith('→ 400'))).toEqual([]);
    expect(await gravadoNa(cena)).toEqual(antes);
  });
});
