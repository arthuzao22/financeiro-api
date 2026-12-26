// S6.8 (QA) · bordas de POST /transferencias e POST /movimentacoes: limite de escritas, CSRF, corpo malformado em
// cada campo (nunca 500), descrição no limite, valor máximo e saldo que não cabe em cada ponta.
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { montarLivroDasAvulsas } from '../../../composicao/movimentacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { banco, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { FANTASMA, resultado } from '../../baixas/__tests__/apoio-do-comprovante.js';
import {
  centavosEm,
  estornarOk,
  incoerenciasNa,
  pedirEstorno,
} from '../../baixas/__tests__/apoio-do-estorno.js';
import { novoMembro } from '../../baixas/__tests__/apoio-do-pedido-de-excesso.js';
import { gravadoNa, novaConta, novoTitulo, pagar } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import {
  ajuste,
  avulsaRecusada,
  type Cena,
  lancadaDe,
  lancar,
  lancarOk,
  novaCena,
  transferenciaRecusada,
  transferidaDe,
  transferir,
  transferirOk,
} from './apoio-das-avulsas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const ESCRITAS_POR_MINUTO = 30;
const MAXIMO = '9999999999999.99';
const NO_MAXIMO = 999_999_999_999_999n;
const NAO_CABE = { status: 422, codigo: 'saldo_fora_do_limite' };

describe('o limite de escritas', () => {
  it('é um só para transferência, avulsa, baixa e estorno, por pessoa', async () => {
    const cena = await novaCena(app);
    const titulo = await novoTitulo(cena);
    const { id } = await lancarOk(cena);
    // Conta também a recusada: 28 inválidas, metade em cada rota.
    for (let n = 2; n < ESCRITAS_POR_MINUTO; n += 2) {
      expect(resultado(await transferir(cena, { valor: 'x' }))).toBe('400 validacao');
      expect(resultado(await lancar(cena, { valor: 'x' }))).toBe('400 validacao');
    }
    await transferirOk(cena);

    const excedente = { status: 429, codigo: 'limite_excedido' };
    expect(await transferenciaRecusada(cena)).toMatchObject(excedente);
    expect(await avulsaRecusada(cena)).toMatchObject(excedente);
    const outras = [
      await pagar(cena, { titulo, corpo: { valorPago: '1.00' } }),
      await pedirEstorno(cena, { id }),
    ];
    expect(outras.map(resultado)).toEqual(['429 limite_excedido', '429 limite_excedido']);
    const { sessao } = await novoMembro(cena);
    lancadaDe(await lancar(cena, {}, { sessao }));
  });
});

describe.each(['/transferencias', '/movimentacoes'])('POST %s', (caminho) => {
  const chave = (): string => novaChave('bordas');
  /** Um corpo que passaria. */
  const corpoBom = (cena: Cena): object => {
    const comum = { valor: '1.00', dataEfetiva: '2026-12-20', descricao: 'Bordas' };
    if (caminho === '/movimentacoes') {
      return { ...comum, tipo: 'tarifa', contaId: cena.contaId, categoriaId: cena.categoriaId };
    }
    return { ...comum, contaOrigemId: cena.contaId, contaDestinoId: cena.outraContaId };
  };

  it('sem sessão → 401; sem o token CSRF, vazio ou de outra sessão → 403, e nada gravado', async () => {
    const cena = await novaCena(app);
    const { sessao: alheia } = await novoMembro(cena);
    const antes = await gravadoNa(cena);
    const enviar = async (cabecalhos: Record<string, string>): Promise<string> =>
      resultado(
        await request(app)
          .post(`/api/v1${caminho}`)
          .set({ 'Idempotency-Key': chave(), ...cabecalhos })
          .send(corpoBom(cena)),
      );
    const Cookie = `sid=${cena.sessao.sid}`;
    expect(await enviar({ 'X-CSRF-Token': cena.sessao.csrf })).toMatch(/^401 /);
    for (const cabecalhos of [
      { Cookie },
      { Cookie, 'X-CSRF-Token': '' },
      { Cookie, 'X-CSRF-Token': alheia.csrf },
    ]) {
      expect(await enviar(cabecalhos)).toBe('403 csrf_invalido');
    }
    expect(await gravadoNa(cena)).toEqual(antes);
    expect(await enviar({ Cookie, 'X-CSRF-Token': cena.sessao.csrf })).toBe('201');
  });

  it('o que não é um objeto JSON bem formado → 400', async () => {
    const cena = await novaCena(app);
    const antes = await gravadoNa(cena);
    const bom = JSON.stringify(corpoBom(cena));
    const ruins = [
      '',
      '{',
      bom.slice(0, -1),
      '[]',
      `[${bom}]`,
      'null',
      '"x"',
      '1',
      '{"__proto__": {"a": 1}}',
    ];
    const comMeioCaractere = [bom.replace('Bordas', '\\ud83d'), bom.replace('"valor"', '"\\udc00"')];
    const vistos: string[] = [];
    for (const corpo of [...ruins, ...comMeioCaractere]) {
      const { status } = await request(app)
        .post(`/api/v1${caminho}`)
        .set({ Cookie: `sid=${cena.sessao.sid}`, 'X-CSRF-Token': cena.sessao.csrf })
        .set({ 'Idempotency-Key': chave(), 'Content-Type': 'application/json' })
        .send(corpo);
      vistos.push(`${corpo.slice(0, 20)} → ${String(status)}`);
    }
    expect(vistos.filter((visto) => !visto.endsWith('→ 400'))).toEqual([]);
    expect(await gravadoNa(cena)).toEqual(antes);
  });
});

/** Os que valem nas duas rotas. */
const RUINS: readonly (readonly [string, object])[] = [
  ['valor número', { valor: 10.9 }],
  ['valor com vírgula', { valor: '10,90' }],
  ['valor com expoente', { valor: '1e3' }],
  ['valor negativo', { valor: '-10.90' }],
  ['três casas', { valor: '10.901' }],
  ['valor acima do banco', { valor: '10000000000000.00' }],
  ['valor em lista', { valor: ['10.90'] }],
  ['sem valor', { valor: undefined }],
  ['data que não existe', { dataEfetiva: '2026-02-29' }],
  ['data com hora', { dataEfetiva: '2026-12-20T00:00:00Z' }],
  ['data no ano zero', { dataEfetiva: '0000-01-01' }],
  ['data número', { dataEfetiva: 20_261_220 }],
  ['descrição nula', { descricao: null }],
  ['descrição número', { descricao: 1 }],
  ['descrição com caractere nulo', { descricao: 'a\u0000b' }],
  ['descrição com quebra de linha', { descricao: 'a\nb' }],
  ['descrição invisível', { descricao: '\u200b' }],
  ['descrição enorme', { descricao: 'x'.repeat(5000) }],
  ['empresa no corpo', { organizacaoId: FANTASMA }],
  ['vários erros de uma vez', { valor: null, dataEfetiva: {}, descricao: [] }],
];

describe('400: cada campo com o tipo, o formato ou o tamanho errado', () => {
  /** Uma cena por rota: são quase 30 escritas em cada. */
  const errados = async (
    cena: Cena,
    casos: readonly (readonly [string, object])[],
    pedir: (corpo: object) => Promise<Response>,
  ): Promise<string[]> => {
    expect(casos.length).toBeLessThan(ESCRITAS_POR_MINUTO);
    const antes = await gravadoNa(cena);
    const vistos: string[] = [];
    for (const [caso, corpo] of casos) vistos.push(`${caso}: ${resultado(await pedir(corpo))}`);
    expect(await gravadoNa(cena)).toEqual(antes);
    return vistos.filter((visto) => !visto.endsWith(': 400 validacao'));
  };

  it('na transferência', async () => {
    const cena = await novaCena(app);
    const daRota = [
      ['origem que não é UUID', { contaOrigemId: 'x' }],
      ['origem nula', { contaOrigemId: null }],
      ['destino em lista', { contaDestinoId: [cena.contaId] }],
      ['sem destino', { contaDestinoId: undefined }],
      ['justificativa', { justificativa: 'Reforço do caixa' }],
      ['duas datas', { dataEntrada: '2026-12-21' }],
    ] as const;
    expect(await errados(cena, [...RUINS, ...daRota], async (corpo) => transferir(cena, corpo))).toEqual([]);
  });

  it('na avulsa', async () => {
    const cena = await novaCena(app);
    const daRota = [
      ['tipo nulo', { tipo: null }],
      ['tipo do protótipo', { tipo: 'constructor' }],
      ['conta que não é UUID', { contaId: 'x' }],
      ['categoria nula', { categoriaId: null }],
      ['centro que não é UUID', { centroDeCustoId: '' }],
      ['sentido desconhecido', ajuste(cena, { sentido: 'SAIDA' })],
      ['justificativa número', ajuste(cena, { justificativa: 1_234_567_890 })],
      ['rateio', { rateio: [{ categoriaId: cena.categoriaId, percentual: '100' }] }],
    ] as const;
    expect(await errados(cena, [...RUINS, ...daRota], async (corpo) => lancar(cena, corpo))).toEqual([]);
  });
});

it('descrição no limite de 200, com emoji: entra inteira; um a mais → 400', async () => {
  const cena = await novaCena(app);
  // O limite conta caracteres, como o contrato e o banco: o emoji vale um, embora ocupe duas posições no texto.
  for (const descricao of ['a'.repeat(200), '😀'.repeat(200), `ç${'a'.repeat(198)}😀`]) {
    expect((await transferirOk(cena, { descricao, valor: '0.01' })).descricao).toBe(descricao);
    expect((await lancarOk(cena, { descricao, valor: '0.01' })).descricao).toBe(descricao);
    const invalida = { status: 400, codigo: 'validacao' };
    expect(await transferenciaRecusada(cena, { descricao: `${descricao}a` })).toMatchObject(invalida);
    expect(await avulsaRecusada(cena, { descricao: `${descricao}a` })).toMatchObject(invalida);
  }
});

describe('valor máximo e saldo que não cabe', () => {
  it('a transferência do maior valor leva cada conta ao seu limite; dali, nem um centavo, e volta', async () => {
    const cena = await novaCena(app);
    const contaOrigemId = await novaConta(cena.empresa, '0.00');
    const contaDestinoId = await novaConta(cena.empresa, '0.00');
    const contas = { contaOrigemId, contaDestinoId };
    const { entrada } = await transferirOk(cena, { ...contas, valor: MAXIMO });
    const noLimite = async (): Promise<bigint[]> => [
      await centavosEm(contaOrigemId),
      await centavosEm(contaDestinoId),
    ];
    expect(await noLimite()).toEqual([-NO_MAXIMO, NO_MAXIMO]);

    const umCentavo = { valor: '0.01' };
    const naOrigem = { contaOrigemId, contaDestinoId: cena.contaId, ...umCentavo };
    expect(await transferenciaRecusada(cena, naOrigem)).toMatchObject(NAO_CABE);
    const noDestino = { contaOrigemId: cena.contaId, contaDestinoId, ...umCentavo };
    expect(await transferenciaRecusada(cena, noDestino)).toMatchObject(NAO_CABE);
    expect(await transferenciaRecusada(cena, { ...contas, ...umCentavo })).toMatchObject(NAO_CABE);

    await estornarOk(cena, entrada.id);
    expect(await noLimite()).toEqual([0n, 0n]);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('a avulsa do maior valor, nos dois sentidos; e o estorno que não cabe', async () => {
    const cena = await novaCena(app);
    const [funda, cheia] = [await novaConta(cena.empresa, '0.00'), await novaConta(cena.empresa, '0.00')];
    await lancarOk(cena, { contaId: funda, valor: MAXIMO });
    const { id } = await lancarOk(cena, { contaId: cheia, tipo: 'rendimento', valor: MAXIMO });
    expect([await centavosEm(funda), await centavosEm(cheia)]).toEqual([-NO_MAXIMO, NO_MAXIMO]);

    expect(await avulsaRecusada(cena, { contaId: funda, valor: '0.01' })).toMatchObject(NAO_CABE);
    const entrada = ajuste(cena, { contaId: cheia, sentido: 'entrada', valor: '0.01' });
    expect(await avulsaRecusada(cena, entrada)).toMatchObject(NAO_CABE);

    // Com a conta de volta ao zero por outra saída, desfazer o rendimento a levaria ao limite negativo.
    await lancarOk(cena, { contaId: cheia, valor: MAXIMO });
    await lancarOk(cena, { contaId: cheia, valor: '0.01' });
    expect(resultado(await pedirEstorno(cena, { id }))).toBe('422 saldo_fora_do_limite');
    expect(await centavosEm(cheia)).toBe(-1n);
  });
});

it('a classificação só é lida na própria empresa, mesmo sem o RLS', async () => {
  const [cena, outra] = [await novaCena(app), await novaCena(app)];
  const { id: movimentacaoId } = await lancarOk(cena);
  const livro = montarLivroDasAvulsas();
  const lidasPor = async (organizacaoId: string): Promise<number> =>
    (await banco.comSistema(async (tx) => livro.classificacoesDe(tx, { organizacaoId, movimentacaoId })))
      .length;
  expect([await lidasPor(cena.empresa), await lidasPor(outra.empresa)]).toEqual([1, 0]);
});

it('ids em maiúsculas são os mesmos: a mesma conta é recusada e a resposta vem em minúsculas', async () => {
  const cena = await novaCena(app);
  const contaDestinoId = cena.contaId.toUpperCase();
  const mesma = { status: 422, codigo: 'transferencia_mesma_conta' };
  expect(await transferenciaRecusada(cena, { contaDestinoId })).toMatchObject(mesma);
  const contaOrigemId = cena.contaId.toUpperCase();
  const resposta = transferidaDe(await transferir(cena, { contaOrigemId }));
  expect(resposta.saida.contaId).toBe(cena.contaId);
});
