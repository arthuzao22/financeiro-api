// S4.9 · POST /titulos/ler-linha-digitavel (D59) no Postgres real: leitura sem gravar nada, o
// código de barras de 44 dígitos convertido na linha (P-33), o título que já usa a linha (RN-07a) e
// as regressões da criação e da edição com o código de barras.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  linhaBancaria,
  linhaDeArrecadacao,
  trocarDigito,
} from '../../../domain/titulos/__tests__/montar-linha.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { cancelarTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import {
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { LeituraDeLinhaSchema } from '../openapi/titulos.respostas.js';
import { semEfeito } from './apoio-de-edicao.js';
import { existente } from './apoio-de-titulos.js';
import { corpoSimples, criar, type Referencias, referencias, ROTA, tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const LEITURA = `${ROTA}/ler-linha-digitavel`;
const Leitura = z.object({ dados: LeituraDeLinhaSchema.strict() }).strict();

/** Linha A do parecer: banco 001, R$ 1.500,00, vencimento 15/01/2027 (fator 1692), e o código dela. */
const A = '00191234546789012345767890123457116920000150000';
const CODIGO_A = '00191169200001500001234567890123456789012345';
const A_FORMATADA = '00191.23454 67890.123457 67890.123457 1 16920000150000';
/** Linha D do parecer: arrecadação em módulo 10, R$ 123,45. */
const D = '826300000013234500580001000000000000000000123455';

async function lerLinha(app: Express, sessao: SessaoWeb, corpo: object): Promise<Response> {
  return request(app)
    .post(LEITURA)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .send(corpo);
}

const dadosDe = (resposta: Response): z.infer<typeof LeituraDeLinhaSchema> => {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return Leitura.parse(resposta.body).dados;
};

async function cena(): Promise<{ app: Express; ref: Referencias }> {
  const app = novaApp();
  return { app, ref: await referencias(app) };
}

async function auditoriasDa(organizacaoId: string): Promise<number> {
  const { rows } = await dono.query<{ total: number }>(
    'select count(*)::int as total from auditoria_logs where organizacao_id = $1',
    [organizacaoId],
  );
  return rows[0]?.total ?? 0;
}

describe('S4.9 · leitura da linha digitável (D59 b)', () => {
  it('bancário: tipo, banco, valor, vencimento e a linha canônica; sem título → null', async () => {
    const { app, ref } = await cena();

    const dados = dadosDe(await lerLinha(app, ref.sessao, { linhaDigitavel: A }));

    expect(dados).toEqual({
      tipo: 'bancario',
      banco: '001',
      valor: '1500.00',
      vencimento: '2027-01-15',
      linhaDigitavel: A,
      tituloExistente: null,
    });
  });

  it('com separadores e o código de barras de 44 → a mesma linha canônica (P-33)', async () => {
    const { app, ref } = await cena();

    const formatada = dadosDe(await lerLinha(app, ref.sessao, { linhaDigitavel: ` ${A_FORMATADA} ` }));
    const codigo = dadosDe(await lerLinha(app, ref.sessao, { linhaDigitavel: CODIGO_A }));

    expect([formatada.linhaDigitavel, codigo.linhaDigitavel]).toEqual([A, A]);
    expect(codigo).toEqual(formatada);
  });

  it('fator 0000 → vencimento null; valor zero → valor null', async () => {
    const { app, ref } = await cena();

    const semFator = dadosDe(
      await lerLinha(app, ref.sessao, { linhaDigitavel: linhaBancaria({ fator: '0000' }) }),
    );
    const semValor = dadosDe(
      await lerLinha(app, ref.sessao, { linhaDigitavel: linhaBancaria({ valor: '0000000000' }) }),
    );

    expect([semFator.valor, semFator.vencimento]).toEqual(['1500.00', null]);
    expect([semValor.valor, semValor.vencimento]).toEqual([null, '2027-01-15']);
  });

  it('arrecadação: sem banco e sem vencimento; o código de barras também', async () => {
    const { app, ref } = await cena();
    const codigoD = [0, 1, 2, 3].map((i) => D.slice(i * 12, i * 12 + 11)).join('');

    const dados = dadosDe(await lerLinha(app, ref.sessao, { linhaDigitavel: D }));
    const doCodigo = dadosDe(await lerLinha(app, ref.sessao, { linhaDigitavel: codigoD }));
    const referencia = dadosDe(
      await lerLinha(app, ref.sessao, { linhaDigitavel: linhaDeArrecadacao({ identificador: '9' }) }),
    );

    expect(dados).toEqual({
      tipo: 'arrecadacao',
      banco: null,
      valor: '123.45',
      vencimento: null,
      linhaDigitavel: D,
      tituloExistente: null,
    });
    expect(doCodigo).toEqual(dados);
    expect([referencia.tipo, referencia.valor]).toEqual(['arrecadacao', null]);
  });

  it.each([
    ['46 dígitos', A.slice(1), 'tamanho'],
    ['49 dígitos', `${D}0`, 'tamanho'],
    ['letra', `${A.slice(0, -1)}X`, 'caracteres'],
    ['DV do campo 2', trocarDigito(A, 20), 'dv_do_campo'],
    ['DV geral', trocarDigito(A, 32), 'dv_geral'],
    ['DV geral no código de barras', `${CODIGO_A.slice(0, 4)}7${CODIGO_A.slice(5)}`, 'dv_geral'],
  ])('%s → 422 linha_digitavel_invalida (%s), sem ecoar a linha', async (_nome, linhaDigitavel, motivo) => {
    const { app, ref } = await cena();

    const resposta = await lerLinha(app, ref.sessao, { linhaDigitavel });

    expect([resposta.status, erroDe(resposta).codigo, erroDe(resposta).detalhes]).toEqual([
      422,
      'linha_digitavel_invalida',
      { motivo },
    ]);
    expect(JSON.stringify(resposta.body)).not.toContain(linhaDigitavel.replace(/\D/g, '').slice(0, 20));
  });

  it('400 validacao: 65 caracteres, vazia, sem o campo e campo extra', async () => {
    const { app, ref } = await cena();
    const corpos = [
      { linhaDigitavel: '1'.repeat(65) },
      { linhaDigitavel: '   ' },
      {},
      { linhaDigitavel: A, tipo: 'pagar' },
    ];

    for (const corpo of corpos) {
      const resposta = await lerLinha(app, ref.sessao, corpo);
      expect([JSON.stringify(corpo), resposta.status, erroDe(resposta).codigo]).toEqual([
        JSON.stringify(corpo),
        400,
        'validacao',
      ]);
    }
  });
});

describe('S4.9 · título que já usa a linha (RN-07a, D59 b)', () => {
  it('RN-07a: título aberto da empresa com a linha → tituloExistente (200, não 409)', async () => {
    const { app, ref } = await cena();
    const criado = tituloDe(
      await criar(app, ref.sessao, { ...corpoSimples(ref), documentoNumero: 'NF 9', linhaDigitavel: A }),
    );

    const dados = dadosDe(await lerLinha(app, ref.sessao, { linhaDigitavel: CODIGO_A }));

    expect(dados.tituloExistente).toEqual({
      id: criado.id,
      tipo: 'pagar',
      status: 'aberto',
      descricao: 'Aluguel de dezembro',
      documentoNumero: 'NF 9',
      valorTotal: '1500.00',
    });
  });

  it('RN-07a: título cancelado com a linha → null', async () => {
    const { app, ref } = await cena();
    const { tituloId } = await existente(ref, {
      linhaDigitavel: A,
      valor: '1500.00',
      vencimento: '2027-01-15',
    });
    await cancelarTitulo(tituloId);

    expect(dadosDe(await lerLinha(app, ref.sessao, { linhaDigitavel: A })).tituloExistente).toBeNull();
  });

  it('RN-06: título de outra empresa com a linha → null', async () => {
    const { app, ref } = await cena();
    const outra = await referencias(app);
    await existente(outra, { linhaDigitavel: A, valor: '1500.00', vencimento: '2027-01-15' });

    expect(dadosDe(await lerLinha(app, ref.sessao, { linhaDigitavel: A })).tituloExistente).toBeNull();
    expect(dadosDe(await lerLinha(app, outra.sessao, { linhaDigitavel: A })).tituloExistente).not.toBeNull();
  });
});

describe('S4.9 · acesso e efeitos (D59 c)', () => {
  it('403 csrf_invalido sem o token CSRF', async () => {
    const { app, ref } = await cena();

    const resposta = await request(app)
      .post(LEITURA)
      .set('Cookie', `sid=${ref.sessao.sid}`)
      .send({ linhaDigitavel: A });

    expect([resposta.status, erroDe(resposta).codigo]).toEqual([403, 'csrf_invalido']);
  });

  it('403 sem_permissao sem titulos.ver; papel leitura com titulos.ver lê', async () => {
    const { app, ref } = await cena();
    const negado = await criarMembro(ref.empresa, { papel: 'leitura', negadas: ['titulos.ver'] });
    const leitor = await criarMembro(ref.empresa, { papel: 'leitura' });

    const semVer = await lerLinha(app, await entrar(app, negado.email), { linhaDigitavel: A });
    const comVer = await lerLinha(app, await entrar(app, leitor.email), { linhaDigitavel: A });

    expect([semVer.status, erroDe(semVer)]).toMatchObject([
      403,
      { codigo: 'sem_permissao', detalhes: { permissao: 'titulos.ver' } },
    ]);
    expect(dadosDe(comVer).linhaDigitavel).toBe(A);
  });

  it('sem Idempotency-Key, repetida, não grava título nem auditoria', async () => {
    const { app, ref } = await cena();
    const antes = await auditoriasDa(ref.empresa);

    const primeira = dadosDe(await lerLinha(app, ref.sessao, { linhaDigitavel: A }));
    const segunda = dadosDe(await lerLinha(app, ref.sessao, { linhaDigitavel: A }));
    await lerLinha(app, ref.sessao, { linhaDigitavel: trocarDigito(A, 32) });

    expect(segunda).toEqual(primeira);
    expect(await auditoriasDa(ref.empresa)).toBe(antes);
    const { rows } = await dono.query<{ total: number }>(
      'select count(*)::int as total from titulos where organizacao_id = $1',
      [ref.empresa],
    );
    expect(rows[0]?.total).toBe(0);
  });
});

describe('S4.9 · regressões com o código de barras (D59 a)', () => {
  it('POST /titulos com os 44 dígitos grava a linha canônica de 47', async () => {
    const { app, ref } = await cena();

    const resposta = await criar(app, ref.sessao, { ...corpoSimples(ref), linhaDigitavel: CODIGO_A });

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
    const criado = tituloDe(resposta);
    expect(criado.linhaDigitavel).toBe(A);
    const { rows } = await dono.query<{ linha: string }>(
      'select linha_digitavel as linha from titulos where id = $1',
      [criado.id],
    );
    expect(rows[0]?.linha).toBe(A);
  });

  it('RN-07a: POST /titulos com o código de uma linha já usada → 409 linha_digitavel_duplicada', async () => {
    const { app, ref } = await cena();
    await existente(ref, { linhaDigitavel: A, valor: '1500.00', vencimento: '2027-01-15' });

    const resposta = await criar(app, ref.sessao, { ...corpoSimples(ref), linhaDigitavel: CODIGO_A });

    expect([resposta.status, erroDe(resposta).codigo]).toEqual([409, 'linha_digitavel_duplicada']);
  });

  it('PATCH /titulos/:id com os 44 da linha já gravada = sem mudança real', async () => {
    const { app, ref } = await cena();
    const t = tituloDe(await criar(app, ref.sessao, { ...corpoSimples(ref), linhaDigitavel: A }));

    await semEfeito({ app, ref, t }, { linhaDigitavel: CODIGO_A });
  });
});
