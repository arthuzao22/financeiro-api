// S6.4f3: as baixas no título (D78 b, c, h). Tudo pelo `GET /titulos/:id`, como o painel faz.
import { randomUUID } from 'node:crypto';
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { estornoDe, lancarUm, type NovoLancamento } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { cancelarTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import type { OpcoesDoMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { TituloSchema } from '../../titulos/openapi/titulos.respostas.js';
import { comprovanteNa, comprovar, estornar, noLivro, tirar } from './apoio-do-comprovante.js';
import { novoMembro } from './apoio-do-pedido-de-excesso.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  novoTitulo,
  pagarOk,
  PARCELA_T,
  ROTA,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Titulo = z.infer<typeof TituloSchema>;
const ANEXAR = ['anexar_comprovante'];
/** A que ainda vale, para quem pode tudo. */
const TODAS = ['anexar_comprovante', 'estornar'];
const DUAS = { total: '2000.00', parcelas: [PARCELA_T, PARCELA_T] };

async function ler(cena: CenaDePagamento, tituloId: string, sessao = cena.sessao): Promise<Response> {
  return request(cena.app).get(`${ROTA}/${tituloId}`).set('Cookie', `sid=${sessao.sid}`);
}

async function obter(cena: CenaDePagamento, tituloId: string, sessao = cena.sessao): Promise<Titulo> {
  const resposta = await ler(cena, tituloId, sessao);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  const { dados } = z.object({ dados: TituloSchema.strict() }).parse(resposta.body);
  return dados;
}

const idsDas = ({ baixas }: Titulo): string[] => baixas.map(({ id }) => id);

/** Pagamento de R$ 100,00 da 1ª parcela, gravado direto no livro. */
const pagamento = (cena: CenaDePagamento, titulo: TituloDaCena, dados: NovoLancamento): NovoLancamento => ({
  contaId: cena.contaId,
  tipo: 'pagamento',
  valor: '100.00',
  alocacoes: [{ parcelaId: titulo.parcelas[0] ?? '', principal: '100.00' }],
  ...dados,
});

describe('D78 h: o que cada baixa mostra', () => {
  it('parcial com encargos + final com desconto, em centavos exatos; a resposta da baixa já a traz', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    expect((await obter(cena, titulo.tituloId)).baixas).toEqual([]);

    const encargos = { multa: '8.00', juros: '1.33' };
    const parcial = await pagarOk(cena, titulo, {
      ...encargos,
      valorPago: '409.34',
      dataEfetiva: '2026-12-11',
    });
    const comum = {
      parcelaId: titulo.parcelas[0],
      contaId: cena.contaId,
      pagouOutrosTitulos: false,
      estornada: false,
      conciliada: false,
      acoesPermitidas: TODAS,
    };
    const primeira = {
      ...comum,
      ...encargos,
      id: parcial.baixa.id,
      dataEfetiva: '2026-12-11',
      valorPago: '409.34',
      valorDaMovimentacao: '409.34',
      principal: '400.01',
      desconto: '0.00',
    };
    expect(parcial.titulo.baixas).toEqual([primeira]);

    const final = await pagarOk(cena, depoisDe(titulo, parcial), {
      valorPago: '589.98',
      desconto: '10.01',
      dataEfetiva: '2026-12-12',
    });
    const ultima = {
      ...comum,
      id: final.baixa.id,
      dataEfetiva: '2026-12-12',
      valorPago: '589.98',
      valorDaMovimentacao: '589.98',
      principal: '599.99',
      multa: '0.00',
      juros: '0.00',
      desconto: '10.01',
    };
    expect(final.titulo).toMatchObject({ status: 'liquidado', baixas: [primeira, ultima] });
    expect((await obter(cena, titulo.tituloId)).baixas).toEqual([primeira, ultima]);
  });

  it('pela data efetiva e, no mesmo dia, pelo id; não pela ordem de gravação', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const livro = await noLivro(cena);
    const [maior, menor, antiga] = ['f', '0', 'f'].map((inicio) => inicio + randomUUID().slice(1));
    for (const [id, data] of [
      [maior, '2026-12-10'],
      [menor, '2026-12-10'],
      [antiga, '2026-12-02'],
    ]) {
      if (id === undefined || data === undefined) throw new Error('caso sem id ou data');
      await lancarUm(livro, pagamento(cena, titulo, { id, data }));
    }
    expect(idsDas(await obter(cena, titulo.tituloId))).toEqual([antiga, menor, maior]);
  });

  it('uma movimentação em duas parcelas e em dois títulos: cada título vê só a parte dele', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena, DUAS);
    const outro = await novoTitulo(cena);
    const [p1 = '', p2 = ''] = titulo.parcelas;
    const [doOutro = ''] = outro.parcelas;
    const encargos = { multa: '1.01', juros: '0.02', desconto: '10.10' };
    const id = await lancarUm(
      await noLivro(cena),
      pagamento(cena, titulo, {
        valor: '1490.93',
        alocacoes: [
          { parcelaId: p2, principal: '300.00' },
          { parcelaId: p1, principal: '500.00', ...encargos },
          { parcelaId: doOutro, principal: '700.00' },
        ],
        classificacoes: Object.entries(encargos).map(([componente, valor]) => ({ componente, valor })),
      }),
    );
    const { baixas } = await obter(cena, titulo.tituloId);
    const daMovimentacao = { id, valorDaMovimentacao: '1490.93', pagouOutrosTitulos: true };
    expect(baixas).toMatchObject([
      { ...daMovimentacao, parcelaId: p1, valorPago: '490.93', principal: '500.00', ...encargos },
      { ...daMovimentacao, parcelaId: p2, valorPago: '300.00', principal: '300.00', desconto: '0.00' },
    ]);
    expect(baixas).toHaveLength(2);
    const doSegundo = (await obter(cena, outro.tituloId)).baixas;
    expect(doSegundo).toMatchObject([{ ...daMovimentacao, parcelaId: doOutro, valorPago: '700.00' }]);
    expect(doSegundo).toHaveLength(1);
  });

  it('título a receber mostra o recebimento', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena, { tipo: 'receber', aprovado: false });
    const recebimento = pagamento(cena, titulo, { tipo: 'recebimento', sentido: 'entrada' });
    const id = await lancarUm(await noLivro(cena), recebimento);
    const { baixas } = await obter(cena, titulo.tituloId);
    expect(baixas).toMatchObject([{ id, valorPago: '100.00', acoesPermitidas: TODAS }]);
  });
});

describe('D78 b: a estornada', () => {
  it('aparece marcada, sem o estorno, e aceita comprovante; a outra baixa segue viva', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const devolvida = await pagarOk(cena, titulo, { valorPago: '100.00' });
    const viva = await pagarOk(cena, depoisDe(titulo, devolvida), { valorPago: '200.00' });
    await estornar(cena, devolvida);
    const { baixas, valorBaixado } = await obter(cena, titulo.tituloId);
    expect(baixas).toMatchObject([
      { id: devolvida.baixa.id, valorPago: '100.00', estornada: true, acoesPermitidas: ANEXAR },
      { id: viva.baixa.id, valorPago: '200.00', estornada: false, acoesPermitidas: TODAS },
    ]);
    expect(baixas).toHaveLength(2);
    expect(valorBaixado).toBe('200.00');
  });

  it('continua à vista na parcela cancelada; no título cancelado, sem ação', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena, { ...DUAS, aprovado: false });
    const livro = await noLivro(cena);
    const paga = { ...pagamento(cena, titulo, { data: '2026-12-10' }), id: randomUUID() };
    await lancarUm(livro, paga);
    await lancarUm(livro, estornoDe(paga, { data: '2026-12-10' }));
    await dono.query(
      `with p as (update parcelas set status = 'cancelada' where id = $1),
            r as (update titulo_rateios set valor = 1000 where titulo_id = $2)
       update titulos set valor_total = 1000 where id = $2`,
      [titulo.parcelas[0], titulo.tituloId],
    );
    const esperada = { id: paga.id, parcelaId: titulo.parcelas[0], estornada: true };
    const antes = await obter(cena, titulo.tituloId);
    expect(antes.parcelas[0]?.status).toBe('cancelada');
    expect(antes.baixas).toMatchObject([{ ...esperada, acoesPermitidas: ANEXAR }]);

    await cancelarTitulo(titulo.tituloId);
    const depois = await obter(cena, titulo.tituloId);
    expect(depois.status).toBe('cancelado');
    expect(depois.baixas).toMatchObject([{ ...esperada, acoesPermitidas: [] }]);
  });
});

describe('D78 c: quem pode e o fluxo do painel', () => {
  it('a ação pede titulos.editar e baixas.registrar; quem só vê o título também vê as baixas', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const { baixa } = await pagarOk(cena, titulo, { valorPago: '1000.00' });
    const casos: readonly [OpcoesDoMembro, string[]][] = [
      [{ papel: 'financeiro' }, TODAS],
      [{ papel: 'operador' }, []],
      [{ papel: 'operador', extras: ['baixas.registrar'] }, ANEXAR],
      [{ papel: 'aprovador', extras: ['baixas.registrar'] }, []],
      [{ papel: 'leitura' }, []],
    ];
    for (const [opcoes, acoesPermitidas] of casos) {
      const { sessao } = await novoMembro(cena, opcoes);
      const { baixas } = await obter(cena, titulo.tituloId, sessao);
      expect(baixas, JSON.stringify(opcoes)).toMatchObject([{ id: baixa.id, acoesPermitidas }]);
      expect(baixas).toHaveLength(1);
    }
  });

  it('só com o título: acha a baixa, anexa e tira o comprovante', async () => {
    const cena = await cenaDePagamento({}, app);
    const { tituloId, ...resto } = await novoTitulo(cena);
    await pagarOk(cena, { tituloId, ...resto }, { valorPago: '1000.00' });

    const [baixa] = (await obter(cena, tituloId)).baixas;
    expect(baixa?.acoesPermitidas).toEqual(TODAS);
    const movimentacaoId = baixa?.id ?? '';
    const arquivoId = await comprovanteNa(cena);
    const posto = await comprovar(cena, tituloId, { arquivoId, movimentacaoId });
    expect(posto.status, JSON.stringify(posto.body)).toBe(201);
    expect(posto.body).toMatchObject({ dados: { baixas: [{ id: movimentacaoId }] } });

    const [anexo] = (await obter(cena, tituloId)).anexos;
    expect(anexo).toMatchObject({ movimentacaoId, tipo: 'comprovante', arquivo: { id: arquivoId } });
    const tirado = await tirar(cena, tituloId, { anexoId: anexo?.id ?? '' });
    expect(tirado.status, JSON.stringify(tirado.body)).toBe(200);
    const depois = await obter(cena, tituloId);
    expect(depois.anexos).toEqual([]);
    expect(idsDas(depois)).toEqual([movimentacaoId]);
  });

  it('o título de outra empresa segue 404', async () => {
    const cena = await cenaDePagamento({}, app);
    const { tituloId, ...resto } = await novoTitulo(cena);
    await pagarOk(cena, { tituloId, ...resto }, { valorPago: '1000.00' });
    const { sessao } = await cenaDePagamento({}, app);
    expect((await ler(cena, tituloId, sessao)).status).toBe(404);
  });
});
