// S6.7c · POST /movimentacoes/:id/estornar: o que volta no título, na parcela e na conta (cenários 1, 3 a 5, 12
// a 16, 21 e 23 do parecer), a auditoria e o que o título mostra das baixas (S6.7d).
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { baixarOk, tituloLido } from './apoio-da-baixa-multipla.js';
import { aReceber } from './apoio-de-recebimento.js';
import { resultado } from './apoio-do-comprovante.js';
import { centavosEm, DIA_DO_ESTORNO, estornarOk, JUSTIFICATIVA, noBanco } from './apoio-do-estorno.js';
import { pagando, parcelaDe } from './apoio-do-lote.js';
import { naVersaoAtual, postarEm } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  movimentacoesNa,
  novoTitulo,
  pagar,
  pagarOk,
  PARCELA_T,
  recusada,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const umaDe = async (cena: CenaDePagamento, valor: string): Promise<TituloDaCena> =>
  novoTitulo(cena, { total: valor, parcelas: [{ ...PARCELA_T, valor }] });

describe('uma parcela', () => {
  it('1: volta o principal, a conta e o título, com a aprovação; o livro ganha a inversa', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const { baixa } = await pagarOk(cena, titulo, { valorPago: '1000.00', descricao: 'Aluguel' });
    const pago = await noBanco(titulo.tituloId);
    expect(pago).toMatchObject({ status: 'liquidado', parcelas: ['liquidada 100000'] });
    expect(await centavosEm(cena.contaId)).toBe(900_000n);

    const estornada = await estornarOk(cena, baixa.id, { dataEfetiva: '2026-12-01' });
    const { estorno, titulos } = estornada;
    expect(estornada.estornoDaOutraPerna).toBeNull();

    expect(estorno).toEqual({
      id: estorno.id,
      estornoDeId: baixa.id,
      parId: null,
      contaId: cena.contaId,
      dataEfetiva: '2026-12-01',
      valor: '1000.00',
      sentido: 'entrada',
      descricao: 'Estorno: Aluguel',
    });
    const parcela = { status: 'aberta', principalEstornado: '1000.00', valorBaixado: '0.00' };
    expect(titulos).toEqual([
      {
        id: titulo.tituloId,
        status: 'aberto',
        versao: pago.versao + 1,
        cadastroAlterado: false,
        parcelas: [{ id: parcelaDe(titulo, 0), ...parcela }],
      },
    ]);
    expect(await noBanco(titulo.tituloId)).toEqual({
      status: 'aberto',
      versao: pago.versao + 1,
      aprovadoEm: pago.aprovadoEm,
      parcelas: ['aberta 0'],
    });
    expect(pago.aprovadoEm).not.toBeNull();
    expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
  });

  it('3 e 4: a 1ª de duas baixas deixa a parcela parcial; a 2ª zera e só sobe a versão', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const primeira = await pagarOk(cena, titulo, { valorPago: '400.00' });
    const segunda = await pagarOk(cena, depoisDe(titulo, primeira), { valorPago: '600.00' });

    await estornarOk(cena, primeira.baixa.id);
    const meio = await noBanco(titulo.tituloId);
    expect(meio).toMatchObject({ status: 'aberto', parcelas: ['parcial 60000'] });
    expect(await centavosEm(cena.contaId)).toBe(940_000n);

    await estornarOk(cena, segunda.baixa.id);
    const fim = { status: 'aberto', versao: meio.versao + 1, parcelas: ['aberta 0'] };
    expect(await noBanco(titulo.tituloId)).toMatchObject(fim);
    expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
  });

  it('5: a versão sobe também sem transição: a baixa com a versão velha → 409', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const primeira = await pagarOk(cena, titulo, { valorPago: '300.00' });
    const segunda = await pagarOk(cena, depoisDe(titulo, primeira), { valorPago: '200.00' });
    const lido = depoisDe(titulo, segunda);

    await estornarOk(cena, segunda.baixa.id);
    const versao = lido.versao + 1;
    const esperado = { status: 'aberto', versao, parcelas: ['parcial 30000'] };
    expect(await noBanco(titulo.tituloId)).toMatchObject(esperado);
    const recusa = { status: 409, codigo: 'estado_alterado', detalhes: { versao } };
    expect(await recusada(cena, { titulo: lido, corpo: { valorPago: '700.00' } })).toEqual(recusa);
  });

  it('21: paga, estorna e paga de novo no mesmo dia → três linhas e a parcela liquidada', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const { baixa } = await pagarOk(cena, titulo, { valorPago: '1000.00' });
    await estornarOk(cena, baixa.id, { dataEfetiva: '2026-12-01' });
    await pagarOk(cena, await naVersaoAtual(titulo), { valorPago: '1000.00' });

    const { rows } = await dono.query<{ sentido: string }>(
      'select sentido from movimentacoes where organizacao_id = $1 order by id',
      [cena.empresa],
    );
    expect(rows.map(({ sentido }) => sentido)).toEqual(['saida', 'entrada', 'saida']);
    const esperado = { status: 'liquidado', parcelas: ['liquidada 100000'] };
    expect(await noBanco(titulo.tituloId)).toMatchObject(esperado);
    expect(await centavosEm(cena.contaId)).toBe(900_000n);
  });

  it('23: com uma baixa viva não cancela; com todas estornadas, cancela', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const uma = await pagarOk(cena, titulo, { valorPago: '500.00' });
    const outra = await pagarOk(cena, depoisDe(titulo, uma), { valorPago: '0.01' });
    const cancelar = async (): Promise<string> => {
      const { versao } = await naVersaoAtual(titulo);
      const corpo = { versao, justificativa: 'Lançado em duplicidade' };
      const caminho = `/titulos/${titulo.tituloId}/cancelar`;
      return resultado(await postarEm(cena, cena.sessao, { caminho, corpo }));
    };
    await estornarOk(cena, uma.baixa.id);
    expect(await cancelar()).toBe('422 titulo_com_baixas');
    await estornarOk(cena, outra.baixa.id);
    expect(await cancelar()).toBe('200');
  });
});

describe('várias parcelas numa movimentação', () => {
  /** T1 inteiro com multa e parte de T2: R$ 1.320,00. */
  async function pagarOsDois(
    cena: CenaDePagamento,
    t2: TituloDaCena,
  ): Promise<{ readonly t1: TituloDaCena; readonly id: string }> {
    const t1 = await novoTitulo(cena);
    const itens = [pagando(t1, 0, [100_000n, { multa: 2_000n }]), pagando(t2, 0, [30_000n])];
    const { baixa } = await baixarOk(cena, itens);
    return { t1, id: baixa.id };
  }

  it('12: pela tela do T2, desfaz os dois; o título mostra antes e depois', async () => {
    const cena = await cenaDePagamento({}, app);
    const t2 = await umaDe(cena, '800.00');
    const { t1, id } = await pagarOsDois(cena, t2);
    expect(await centavosEm(cena.contaId)).toBe(868_000n);
    const antes = [await noBanco(t1.tituloId), await noBanco(t2.tituloId)];

    const mostrada = {
      id,
      valorPago: '300.00',
      valorDaMovimentacao: '1320.00',
      pagouOutrosTitulos: true,
      estornada: false,
      acoesPermitidas: ['anexar_comprovante', 'estornar'],
    };
    expect((await tituloLido(cena, t2.tituloId)).baixas).toMatchObject([mostrada]);

    const { estorno, titulos } = await estornarOk(cena, id);

    expect(estorno).toMatchObject({ valor: '1320.00', descricao: 'Estorno: Baixa múltipla (2 parcelas)' });
    const ids = titulos.map((titulo) => titulo.id);
    expect(ids).toEqual([t1.tituloId, t2.tituloId].sort());
    const principais = titulos.flatMap(({ parcelas }) => parcelas).map((p) => p.principalEstornado);
    expect(principais.sort()).toEqual(['1000.00', '300.00']);
    const [doT1, doT2] = [await noBanco(t1.tituloId), await noBanco(t2.tituloId)];
    for (const titulo of [doT1, doT2]) {
      expect(titulo).toMatchObject({ status: 'aberto', parcelas: ['aberta 0'] });
    }
    expect([doT1.versao, doT2.versao]).toEqual(antes.map(({ versao }) => versao + 1));
    expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
    expect(await movimentacoesNa(cena.empresa)).toBe(2);
    const depois = { ...mostrada, estornada: true, acoesPermitidas: ['anexar_comprovante'] };
    const { baixas } = await tituloLido(cena, t2.tituloId);
    expect(baixas).toMatchObject([depois]);
    expect(baixas).toHaveLength(1);
  });

  it('13: a outra baixa do T2 fica, e a parcela volta para parcial', async () => {
    const cena = await cenaDePagamento({}, app);
    const t2 = await umaDe(cena, '800.00');
    const { id } = await pagarOsDois(cena, depoisDe(t2, await pagarOk(cena, t2, { valorPago: '100.00' })));
    expect(await centavosEm(cena.contaId)).toBe(858_000n);
    expect((await noBanco(t2.tituloId)).parcelas).toEqual(['parcial 40000']);
    await estornarOk(cena, id);
    expect((await noBanco(t2.tituloId)).parcelas).toEqual(['parcial 10000']);
    expect(await centavosEm(cena.contaId)).toBe(990_000n);
  });

  it('14: três parcelas do mesmo título: uma entrada, e a versão sobe 1', async () => {
    const cena = await cenaDePagamento({}, app);
    const valores = [3_333n, 3_333n, 3_334n];
    const parcelas = ['33.33', '33.33', '33.34'].map((valor) => ({ ...PARCELA_T, valor }));
    const titulo = await novoTitulo(cena, { total: '100.00', parcelas });
    const itens = valores.map((valor, i) => pagando(titulo, i, [valor]));
    const { baixa } = await baixarOk(cena, itens);
    const { versao } = await noBanco(titulo.tituloId);
    const [mostrada] = (await tituloLido(cena, titulo.tituloId)).baixas;
    expect(mostrada).toMatchObject({ valorDaMovimentacao: '100.00', pagouOutrosTitulos: false });

    const { estorno } = await estornarOk(cena, baixa.id);

    expect(estorno.valor).toBe('100.00');
    const esperado = { status: 'aberto', versao: versao + 1, parcelas: Array(3).fill('aberta 0') };
    expect(await noBanco(titulo.tituloId)).toMatchObject(esperado);
    expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
  });

  it('D83 l: uma auditoria por parcela, na original, com o estorno e a justificativa', async () => {
    const cena = await cenaDePagamento({}, app);
    const t2 = await umaDe(cena, '800.00');
    const { t1, id } = await pagarOsDois(cena, t2);
    const { estorno } = await estornarOk(cena, id);

    const { rows } = await dono.query<{ depois: Record<string, unknown> }>(
      `select depois from auditoria_logs
        where acao = 'baixa.estornar' and organizacao_id = $1 and usuario_id = $2 and entidade_id = $3
          and entidade_tipo = 'baixa' order by (depois ->> 'principal')::numeric desc`,
      [cena.empresa, cena.usuarioId, id],
    );
    const comum = {
      estornoId: estorno.id,
      justificativa: JUSTIFICATIVA,
      contaId: cena.contaId,
      dataEfetiva: DIA_DO_ESTORNO,
      juros: '0.00',
      desconto: '0.00',
      valorDaMovimentacao: '1320.00',
      quantidadeDeParcelas: 2,
    };
    const doT1 = { tituloId: t1.tituloId, parcelaId: parcelaDe(t1, 0), valorPago: '1020.00' };
    const doT2 = { tituloId: t2.tituloId, parcelaId: parcelaDe(t2, 0), valorPago: '300.00' };
    expect(rows.map(({ depois }) => depois)).toEqual([
      { ...comum, ...doT1, principal: '1000.00', multa: '20.00' },
      { ...comum, ...doT2, principal: '300.00', multa: '0.00' },
    ]);
  });
});

describe('recebimento', () => {
  const RECEBIDO = { valorPago: '1010.00', juros: '10.00', dataEfetiva: '2026-12-14' };

  it('15: o estorno sai da conta, e o título volta para aberto', async () => {
    const cena = await aReceber(app);
    const { baixa } = await pagarOk(cena, cena.titulo, RECEBIDO);
    expect(await centavosEm(cena.contaId)).toBe(101_000n);
    const { estorno } = await estornarOk(cena, baixa.id);
    expect(estorno).toMatchObject({ sentido: 'saida', valor: '1010.00' });
    const esperado = { status: 'aberto', parcelas: ['aberta 0'] };
    expect(await noBanco(cena.titulo.tituloId)).toMatchObject(esperado);
    expect(await centavosEm(cena.contaId)).toBe(0n);
  });

  it('16: com o dinheiro já gasto, a conta fica negativa', async () => {
    const cena = await aReceber(app);
    const { baixa } = await pagarOk(cena, cena.titulo, RECEBIDO);
    const aPagar = await umaDe(cena, '600.00');
    expect((await pagar(cena, { titulo: aPagar, corpo: { valorPago: '600.00' } })).status).toBe(201);
    expect(await centavosEm(cena.contaId)).toBe(41_000n);
    await estornarOk(cena, baixa.id);
    expect(await centavosEm(cena.contaId)).toBe(-60_000n);
  });
});
