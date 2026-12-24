// S6.4b · QA: quem paga, isolamento de quem tem duas empresas, formatos da entrada e limites do numeric(15,2).
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import {
  encerrarTudo,
  erroDe,
  mudarStatusDaEmpresa,
  trocar,
  novaApp,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { gravarVinculo } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  gravadoNa,
  movimentacoesNa,
  novaConta,
  novoTitulo,
  pagar,
  pagarOk,
  recusada,
  registradaDe,
  ROTA,
  type TituloDaCena,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool, e o Postgres tem 100 conexões. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const INTEGRAL = { valorPago: '1000.00' };

describe('quem paga', () => {
  it('o operador com a permissão extra paga', async () => {
    const cena = await cenaDePagamento({ papel: 'operador', extras: ['baixas.registrar'] }, app);
    await pagarOk(cena, await novoTitulo(cena), INTEGRAL);
  });

  it('o admin da empresa com a permissão negada não paga', async () => {
    const cena = await cenaDePagamento({ negadas: ['baixas.registrar'] }, app);
    const recusa = await recusada(cena, { titulo: await novoTitulo(cena), corpo: INTEGRAL });
    expect(recusa).toMatchObject({ status: 403, codigo: 'sem_permissao' });
  });

  it('empresa já suspensa → 401 sessao_invalida (a sessão cai antes, docs/02 §6)', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    await mudarStatusDaEmpresa(cena.empresa, 'suspensa');
    expect(await recusada(cena, { titulo, corpo: INTEGRAL })).toMatchObject({
      status: 401,
      codigo: 'sessao_invalida',
    });
  });

  /** O pedido sem um dos cabeçalhos. */
  const semCabecalho = async (cena: CenaDePagamento, falta: string): Promise<Response> => {
    const { tituloId, versao, parcelas } = await novoTitulo(cena);
    const cabecalhos = {
      Cookie: `sid=${cena.sessao.sid}`,
      'X-CSRF-Token': cena.sessao.csrf,
      'Idempotency-Key': novaChave('baixas'),
    };
    const enviados = Object.entries(cabecalhos).filter(([nome]) => nome !== falta);
    return request(cena.app)
      .post(`${ROTA}/${tituloId}/baixas`)
      .set(Object.fromEntries(enviados))
      .send({
        ...INTEGRAL,
        versao,
        parcelaId: parcelas[0],
        contaId: cena.contaId,
        dataEfetiva: '2026-12-01',
      });
  };

  it.each([
    ['Cookie', 401, 'nao_autenticado'],
    ['X-CSRF-Token', 403, 'csrf_invalido'],
    ['Idempotency-Key', 400, 'idempotency_key_obrigatoria'],
  ])('sem %s → %i %s', async (falta, status, codigo) => {
    const cena = await cenaDePagamento({}, app);
    const resposta = await semCabecalho(cena, falta);
    expect([resposta.status, erroDe(resposta).codigo]).toEqual([status, codigo]);
    expect(await movimentacoesNa(cena.empresa)).toBe(0);
  });
});

/** Quem paga nas duas empresas, com a sessão na `a`. */
async function duasEmpresas(): Promise<{ readonly a: CenaDePagamento; readonly b: CenaDePagamento }> {
  const a = await cenaDePagamento({}, app);
  const b = await cenaDePagamento({}, app);
  await gravarVinculo(b.empresa, a.usuarioId, { papel: 'admin_empresa' });
  return { a, b };
}

describe('quem tem vínculo nas duas empresas só alcança a ativa', () => {
  it('título, parcela e conta da outra, um de cada vez → recusa, e nenhuma das duas muda', async () => {
    const { a, b } = await duasEmpresas();
    const [daA, daB] = [await novoTitulo(a), await novoTitulo(b)];
    const casos: readonly [TituloDaCena, object, string][] = [
      [{ ...daA, tituloId: daB.tituloId }, {}, 'nao_encontrado'],
      [daB, { contaId: b.contaId }, 'nao_encontrado'],
      [daA, { parcelaId: daB.parcelas[0] }, 'nao_encontrado'],
      [daA, { contaId: b.contaId }, 'conta_inexistente'],
    ];
    const antes = await gravadoNa(b);
    for (const [titulo, extra, codigo] of casos) {
      expect(await recusada(a, { titulo, corpo: { ...INTEGRAL, ...extra } })).toMatchObject({ codigo });
    }
    expect(await gravadoNa(b)).toEqual(antes);
  });

  it('a mesma chave nas duas empresas: conflito enquanto vale; vencida, paga a da empresa ativa', async () => {
    const { a, b } = await duasEmpresas();
    const chave = novaChave('baixas');
    registradaDe(await pagar(a, { titulo: await novoTitulo(a), corpo: INTEGRAL }, { chave }));
    expect((await trocar(a.app, a.sessao, b.empresa)).status).toBe(200);
    const naB = { ...b, sessao: a.sessao };
    const alvo = { titulo: await novoTitulo(b), corpo: INTEGRAL };
    expect(await recusada(naB, alvo, { chave })).toMatchObject({ codigo: 'idempotencia_conflito' });
    await vencerReserva(chave);
    registradaDe(await pagar(naB, alvo, { chave }));
    expect([await movimentacoesNa(a.empresa), await movimentacoesNa(b.empresa)]).toEqual([1, 1]);
  });
});

describe('entrada', () => {
  it('400: formatos que não são dinheiro, data, id ou versão', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const errados: readonly [string, unknown][] = [
      ...['1e3', '1,000.00', ' 1000.00', '+1000.00', '01000.00', '1000.', '.50', '٣.00', '', 'NaN'].map(
        (valor): [string, unknown] => ['valorPago', valor],
      ),
      ['valorPago', '10000000000000.00'],
      ['valorPago', null],
      ['desconto', ['1.00']],
      ['juros', null],
      ['dataEfetiva', '2027-02-29'],
      ['dataEfetiva', '2026-12-01T00:00:00Z'],
      ['dataEfetiva', '01/12/2026'],
      ['dataEfetiva', '0000-01-01'],
      ['parcelaId', 'p1'],
      ['contaId', undefined],
      ['versao', '2'],
      ['versao', 2.5],
      ['descricao', 'a\u0000b'],
      ['descricao', 'x'.repeat(5000)],
    ];
    const vistos: unknown[] = [];
    for (const [campo, valor] of errados) {
      const resposta = await pagar(cena, { titulo, corpo: { ...INTEGRAL, [campo]: valor } });
      vistos.push([campo, valor, resposta.status, erroDe(resposta).detalhes]);
    }
    expect(vistos).toMatchObject(
      errados.map(([campo, valor]) => [campo, valor, 400, { campos: [{ caminho: campo }] }]),
    );
    expect(await movimentacoesNa(cena.empresa)).toBe(0);
  });

  it('id em maiúsculas é o mesmo; versão enorme é estado_alterado; id que não é UUID não é 500', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const corpo = { ...INTEGRAL, versao: 9_007_199_254_740_991 };
    expect(await recusada(cena, { titulo, corpo })).toMatchObject({ codigo: 'estado_alterado' });
    const semUuid = { titulo: { ...titulo, tituloId: 'abc' }, corpo: INTEGRAL };
    expect((await recusada(cena, semUuid)).status).toBeLessThan(500);
    const maiusculas = {
      parcelaId: titulo.parcelas[0]?.toUpperCase(),
      contaId: cena.contaId.toUpperCase(),
      valorPago: '1000',
    };
    const emCaixaAlta = { ...titulo, tituloId: titulo.tituloId.toUpperCase() };
    expect((await pagarOk(cena, emCaixaAlta, maiusculas)).baixa).toMatchObject({
      parcelaId: titulo.parcelas[0],
      contaId: cena.contaId,
      valorPago: '1000.00',
    });
  });
});

describe('o maior valor de numeric(15,2)', () => {
  const MAXIMO = '9999999999999.99';
  const NO_LIMITE = { total: MAXIMO, parcelas: [{ valor: MAXIMO, vencimento: '2026-12-01' }] };

  it('paga e a conta vai de zero ao mínimo; o próximo centavo não cabe', async () => {
    const cena = await cenaDePagamento({}, app);
    const contaId = await novaConta(cena.empresa, '0.00');
    const { titulo } = await pagarOk(cena, await novoTitulo(cena, NO_LIMITE), { contaId, valorPago: MAXIMO });
    expect(titulo).toMatchObject({ status: 'liquidado', saldo: '0.00' });
    expect(await saldoDe(contaId)).toBe(`-${MAXIMO}`);
    const centavo = { titulo: await novoTitulo(cena), corpo: { contaId, valorPago: '0.01' } };
    expect(await recusada(cena, centavo)).toMatchObject({ status: 422, codigo: 'saldo_fora_do_limite' });
  });

  it('encargo e desconto no limite: recusa ou grava exato, nunca 500', async () => {
    const cena = await cenaDePagamento({}, app);
    const contaId = await novaConta(cena.empresa, MAXIMO);
    const titulo = await novoTitulo(cena, { aprovado: false });
    const demais = { valorPago: '0.01', desconto: MAXIMO };
    expect(await recusada(cena, { titulo, corpo: demais })).toMatchObject({ codigo: 'baixa_acima_do_saldo' });
    const soEncargo = { valorPago: MAXIMO, juros: MAXIMO, multa: MAXIMO };
    expect(await recusada(cena, { titulo, corpo: soEncargo })).toMatchObject({
      codigo: 'baixa_sem_principal',
    });
    const umCentavo = { contaId, valorPago: MAXIMO, juros: '9999999999999.98' };
    const { baixa } = await pagarOk(cena, titulo, umCentavo);
    expect(baixa).toMatchObject({ principal: '0.01', juros: '9999999999999.98' });
    expect(await saldoDe(contaId)).toBe('0.00');
  });
});
