// S6.6c · POST /baixas pela rota, no Postgres real (D82): o que grava e o que devolve. O número é o do
// cenário do finance-analyst, com as datas três meses antes.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ultimaSolicitacao } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { ParcelaDaAgendaSchema } from '../../titulos/openapi/titulos.respostas.js';
import {
  auditadasEm,
  baixarOk,
  corpoDaMultipla,
  loteRecusado,
  multiplaRecusada,
} from './apoio-da-baixa-multipla.js';
import type { Pagamento } from './apoio-do-nucleo.js';
import { DESNECESSARIO, pedidoRecusado, pedirOk } from './apoio-do-pedido-de-excesso.js';
import { pagando, parcelaDe } from './apoio-do-lote.js';
import { corpoDe, naVersaoAtual, novaSala, pedirTeto, semAprovacao } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  classificacoesDe,
  movimentacoesNa,
  novaConta,
  novoTitulo,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const EM_DIA = { vencimento: '2026-12-10' };
const cena = async (): Promise<CenaDePagamento> => cenaDePagamento({}, app);

async function statusDoPedido(solicitacaoId: string): Promise<string | undefined> {
  const { rows } = await dono.query<{ status: string }>(
    'select status from solicitacoes_aprovacao where id = $1',
    [solicitacaoId],
  );
  return rows[0]?.status;
}

describe('POST /baixas', () => {
  it('1 e 9: três parcelas de dois títulos, uma saída, com a conta curta', async () => {
    const sala = await cena();
    const contaId = await novaConta(sala.empresa, '1000.00');
    const parcelas = ['1000.00', '500.00'].map((valor) => ({ valor, ...EM_DIA }));
    const t1 = await novoTitulo(sala, { total: '1500.00', parcelas, aprovado: false });
    const soUma = [{ valor: '333.33', ...EM_DIA }];
    const t2 = await novoTitulo(sala, { total: '333.33', parcelas: soUma, aprovado: false });
    const itens = [pagando(t2, 0, [33_333n]), pagando(t1, 1, [50_000n]), pagando(t1, 0, [100_000n])];

    const { baixa, titulos } = await baixarOk(sala, itens, { contaId });

    const semEncargos = { multa: '0.00', juros: '0.00', desconto: '0.00' };
    const daParcela = (tituloId: string, parcelaId: string, valor: string): object => ({
      ...{ tituloId, parcelaId, valorPago: valor, principal: valor },
      ...semEncargos,
    });
    expect(baixa).toEqual({
      id: baixa.id,
      contaId,
      dataEfetiva: '2026-12-09',
      valorPago: '1833.33',
      descricao: 'Baixa múltipla (3 parcelas)',
      parcelas: [
        daParcela(t2.tituloId, parcelaDe(t2, 0), '333.33'),
        daParcela(t1.tituloId, parcelaDe(t1, 1), '500.00'),
        daParcela(t1.tituloId, parcelaDe(t1, 0), '1000.00'),
      ],
    });
    expect(titulos).toEqual(
      [t2, t1].map(({ tituloId: id }) => ({ id, status: 'liquidado', versao: 2, cadastroAlterado: false })),
    );
    expect(await saldoDe(contaId)).toBe('-833.33');
    expect(await movimentacoesNa(sala.empresa)).toBe(1);
    expect(await auditadasEm(baixa.id)).toHaveLength(3);
  });

  it.each([
    ['2: pagar', 'pagar', '8179.00', { juros_pagos: '6.00', multa_paga: '30.00', desconto_obtido: '15.00' }],
    [
      '3: receber',
      'receber',
      '11821.00',
      { juros_recebidos: '6.00', multa_recebida: '30.00', desconto_concedido: '15.00' },
    ],
  ] as const)('%s com multa em duas parcelas: uma classificação por componente', async (...caso) => {
    const [, tipo, saldo, classificacoes] = caso;
    const sala = await cena();
    const atrasada = { vencimento: '2026-11-27', multaPct: '2', jurosMesPct: '1' };
    const parcelas = ['1000.00', '500.00'].map((valor) => ({ valor, ...atrasada }));
    const t1 = await novoTitulo(sala, { tipo, total: '1500.00', parcelas, aprovado: tipo === 'pagar' });
    const soUma = [{ valor: '300.00', vencimento: '2026-12-20' }];
    const t2 = await novoTitulo(sala, { tipo, total: '300.00', parcelas: soUma, aprovado: false });
    const pagamentos = [
      pagando(t1, 0, [100_000n, { multa: 2_000n, juros: 400n }]),
      pagando(t1, 1, [50_000n, { multa: 1_000n, juros: 200n }]),
      pagando(t2, 0, [30_000n, { desconto: 1_500n }]),
    ];
    const { baixa } = await baixarOk(sala, pagamentos, { justificativa: 'Acordo de pagamento' });
    expect(baixa).toMatchObject({
      valorPago: '1821.00',
      parcelas: [
        { valorPago: '1024.00', principal: '1000.00', multa: '20.00', juros: '4.00' },
        { valorPago: '512.00', principal: '500.00', multa: '10.00', juros: '2.00' },
        { valorPago: '285.00', principal: '300.00', desconto: '15.00' },
      ],
    });
    expect(await classificacoesDe(baixa.id)).toEqual(classificacoes);
    expect(await saldoDe(sala.contaId)).toBe(saldo);
  });

  it('uma parcela só, em parte: a descrição no singular, ou a do pedido', async () => {
    const sala = await cena();
    const titulo = await novoTitulo(sala, { aprovado: false });
    const primeira = await baixarOk(sala, [pagando(titulo, 0, [40_000n])]);
    expect(primeira.baixa.descricao).toBe('Baixa múltipla (1 parcela)');
    expect(primeira.titulos).toMatchObject([{ status: 'aberto', versao: 2 }]);
    const naVersaoNova = { ...titulo, versao: 2 };
    const comTexto = { descricao: 'Pix de dezembro' };
    const segunda = await baixarOk(sala, [pagando(naVersaoNova, 0, [60_000n])], comTexto);
    expect(segunda.baixa.descricao).toBe('Pix de dezembro');
    expect(segunda.titulos).toMatchObject([{ status: 'liquidado', versao: 3 }]);
  });

  it('23: a versão do título na agenda serve para baixar, e sobe uma vez com duas parcelas', async () => {
    const sala = await cena();
    const parcelas = ['1000.00', '1000.00'].map((valor) => ({ valor, ...EM_DIA }));
    await novoTitulo(sala, { total: '2000.00', parcelas });
    await novoTitulo(sala, { aprovado: false });
    const agenda = await request(app).get('/api/v1/parcelas').set('Cookie', `sid=${sala.sessao.sid}`);
    const { dados } = z.object({ dados: z.array(ParcelaDaAgendaSchema) }).parse(agenda.body);
    expect(dados).toHaveLength(3);
    const itens = dados.map(({ id: parcela, titulo }): Pagamento => {
      return { titulo: titulo.id, versao: titulo.versao, parcela, principal: 50_000n };
    });
    const { titulos } = await baixarOk(sala, itens);
    const lidas = new Map(itens.map(({ titulo, versao = 0 }) => [titulo, versao]));
    expect(titulos.map(({ id, versao }) => [id, versao])).toEqual(
      [...lidas].map(([id, versao]) => [id, versao + 1]),
    );
    expect([...lidas.values()].sort()).toEqual([1, 2]);
  });
});

describe('pedidos de excesso', () => {
  it('20: a parcela liquidada encerra o pedido pendente dela; a parcial o mantém', async () => {
    const sala = await novaSala(app);
    const titulo = await semAprovacao(sala, [100_000n, 50_000n]);
    const daPrimeira = await pedirTeto(sala, titulo, { teto: 400_000n });
    const daSegunda = await pedirTeto(sala, titulo, { teto: 400_000n, parcela: 1 });
    const lido = await naVersaoAtual(titulo);
    await baixarOk(sala, [pagando(lido, 0, [100_000n]), pagando(lido, 1, [20_000n])]);
    expect([await statusDoPedido(daPrimeira), await statusDoPedido(daSegunda)]).toEqual([
      'cancelada',
      'pendente',
    ]);
  });

  it('10 e a saída do contrato: só a soma passa; paga uma, o excesso da outra é aceito', async () => {
    const sala = await novaSala(app);
    const titulo = await semAprovacao(
      sala,
      Array.from({ length: 10 }, () => 49_000n),
    );
    const comMulta = (indice: number): Pagamento => pagando(titulo, indice, [49_000n, { multa: 6_000n }]);
    const daVez = { limite: '39.99', informado: '60.00', excesso: '20.01', totalComEncargos: '5020.00' };
    const recusa = await multiplaRecusada(sala, corpoDaMultipla(sala, [comMulta(1), comMulta(0)]));
    expect(recusa).toEqual(
      loteRecusado(
        ...[1, 0].map((indice) => ({
          tituloId: titulo.tituloId,
          parcelaId: parcelaDe(titulo, indice),
          codigo: 'encargos_exigem_aprovacao',
          ...daVez,
        })),
      ),
    );
    const daSegunda = corpoDe(49_000n, 6_000n, { parcelaId: parcelaDe(titulo, 1) });
    expect(await pedidoRecusado(sala, { titulo, corpo: daSegunda })).toMatchObject(DESNECESSARIO);
    await baixarOk(sala, [comMulta(0)]);
    const pago = await naVersaoAtual(titulo);
    const pedido = await pedirOk(sala, { titulo: pago, corpo: daSegunda });
    expect(pedido.nova).toBe(true);
    expect((await ultimaSolicitacao(titulo.tituloId))?.status).toBe('pendente');
  });
});
