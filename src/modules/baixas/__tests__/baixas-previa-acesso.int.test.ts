// S6.5b1 · QA da prévia da baixa: os limites por minuto, a empresa ativa e a consulta malformada (RN-09).
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  trocar,
} from '../../auth/__tests__/cenario-de-auth.js';
import { gravarVinculo } from '../../equipe/__tests__/cenario-de-equipe.js';
import { baixarComo, prever, preverOk } from './apoio-da-previa.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  gravadoNa,
  novoTitulo,
  pagar,
  registradaDe,
  ROTA,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

const ESCRITAS_POR_MINUTO = 30;
/** O geral, por sessão: cabem as escritas e sobra pouco, para a prévia também o alcançar. */
const POR_MINUTO = 40;

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool no Postgres. */
const app = novaApp({ porMinuto: POR_MINUTO });

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const resultado = (resposta: Response): readonly unknown[] => [resposta.status, erroDe(resposta).codigo];

describe('limites por minuto', () => {
  it('a prévia não gasta o de escritas de títulos', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    for (let i = 0; i < ESCRITAS_POR_MINUTO; i += 1) await preverOk(cena, titulo);
    registradaDe(await baixarComo(cena, titulo, await preverOk(cena, titulo)));
  });

  it('com o de escritas esgotado a prévia responde, até o limite geral', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const velha = { titulo, corpo: { versao: 99, valorPago: '1.00' } };
    for (let i = 0; i < ESCRITAS_POR_MINUTO; i += 1) expect((await pagar(cena, velha)).status).toBe(409);
    expect(resultado(await pagar(cena, velha))).toEqual([429, 'limite_excedido']);
    const usadas = ESCRITAS_POR_MINUTO + 1;
    for (let i = usadas; i < POR_MINUTO; i += 1) await preverOk(cena, titulo);
    expect(resultado(await prever(cena, { titulo }))).toEqual([429, 'limite_excedido']);
  });
});

describe('a empresa ativa', () => {
  it('sem empresa ativa → 403 sem_organizacao_ativa', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const semVinculo = await entrar(app, (await criarUsuario()).email);
    expect(resultado(await prever(cena, { titulo }, semVinculo))).toEqual([403, 'sem_organizacao_ativa']);
  });

  it('com vínculo nas duas empresas, só vê o título da ativa', async () => {
    const [a, b] = [await cenaDePagamento({}, app), await cenaDePagamento({}, app)];
    await gravarVinculo(b.empresa, a.usuarioId, { papel: 'admin_empresa' });
    const [daA, daB] = [await novoTitulo(a), await novoTitulo(b)];
    expect(resultado(await prever(a, { titulo: daB }))).toEqual([404, 'nao_encontrado']);
    expect((await trocar(app, a.sessao, b.empresa)).status).toBe(200);
    expect((await preverOk(a, daB)).saldo).toBe('1000.00');
    expect(resultado(await prever(a, { titulo: daA }))).toEqual([404, 'nao_encontrado']);
  });
});

describe('400: a consulta como chega na URL', () => {
  const crua = async (
    { sessao }: CenaDePagamento,
    { tituloId }: Pick<TituloDaCena, 'tituloId'>,
    consulta: string,
  ): Promise<Response> =>
    request(app).get(`${ROTA}/${tituloId}/baixas/previa?${consulta}`).set('Cookie', `sid=${sessao.sid}`);

  it('campo a mais, repetido ou que falta, e data ou valor inválido', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const parcela = `parcelaId=${titulo.parcelas[0] ?? ''}`;
    const casos: readonly (readonly [consulta: string, campo: string])[] = [
      ['', 'parcelaId'],
      [`${parcela}&${parcela}`, 'parcelaId'],
      [`${parcela}&dataEfetiva=2026-12-01&dataEfetiva=2026-12-01`, 'dataEfetiva'],
      [`${parcela}&dataEfetiva=2027-02-29`, 'dataEfetiva'],
      [`${parcela}&dataEfetiva=0000-01-01`, 'dataEfetiva'],
      [`${parcela}&dataEfetiva=2026-12-01T00:00:00Z`, 'dataEfetiva'],
      [`${parcela}&dataEfetiva=01/12/2026`, 'dataEfetiva'],
      [`${parcela}&principal=`, 'principal'],
      [`${parcela}&principal=1e3`, 'principal'],
      [`${parcela}&principal=10000000000000.00`, 'principal'],
    ];
    const antes = await gravadoNa(cena);
    for (const [consulta, campo] of casos) {
      const resposta = await crua(cena, titulo, consulta);
      expect([consulta, ...resultado(resposta)]).toEqual([consulta, 400, 'validacao']);
      expect(erroDe(resposta).detalhes, consulta).toMatchObject({ campos: [{ caminho: campo }] });
    }
    for (const aMais of ['versao=2', 'multa=0.00', 'organizacaoId=x', 'principal[]=1.00', 'PRINCIPAL=1.00']) {
      expect(resultado(await crua(cena, titulo, `${parcela}&${aMais}`)), aMais).toEqual([400, 'validacao']);
    }
    expect(resultado(await crua(cena, { tituloId: 'abc' }, parcela))).toEqual([400, 'validacao']);
    expect(await gravadoNa(cena)).toEqual(antes);
  });
});
