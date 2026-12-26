// S6.5 · QA: receber pela rota, no centavo: cenários 6 a 8 e 11 a 18 do parecer e a competência. As datas já
// passaram no relógio real.
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { cancelarTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { aReceber, SEM_ENCARGOS, tituloAReceber } from './apoio-de-recebimento.js';
import { livroGravadoNa } from './apoio-do-livro-gravado.js';
import { depoisDe, pagarOk, recusada } from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool, e o Postgres tem 100 conexões. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const INTEGRAL = { valorPago: '1000.00' };
const JUSTIFICATIVA = 'Acordo com o cliente';
const DIA_24 = '2026-12-24';
/** Dez dias de atraso: 2% de multa e 1% ao mês. */
const PREVISTOS = { multa: '20.00', juros: '3.33', desconto: '0.00' };

describe('o que se recebe, no centavo', () => {
  it('6: desconto depois do prazo, com justificativa (D89); o sugerido fica zero na auditoria', async () => {
    const parcelas = [{ descontoValor: '50.00', descontoAte: '2026-12-10' }];
    const cena = await aReceber(app, { parcelas });
    const doDia = { dataEfetiva: '2026-12-11', valorPago: '950.00', desconto: '50.00' };
    const corpo = { ...doDia, justificativa: JUSTIFICATIVA };
    const { baixa, titulo } = await pagarOk(cena, cena.titulo, corpo);
    expect([baixa.principal, titulo.status]).toEqual(['1000.00', 'liquidado']);
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      livro: [{ valor: '950.00', sentido: 'entrada' }],
      classificacoes: { desconto: 'desconto_concedido 50.00' },
      encargos: [[SEM_ENCARGOS, { ...SEM_ENCARGOS, desconto: '50.00' }]],
    });
    expect(await saldoDe(cena.contaId)).toBe('950.00');
  });

  it('7: juros menores que os previstos; a diferença não vira desconto', async () => {
    const cena = await aReceber(app);
    const encargos = { multa: '20.00', juros: '2.00' };
    await pagarOk(cena, cena.titulo, { dataEfetiva: DIA_24, valorPago: '1022.00', ...encargos });
    const gravado = await livroGravadoNa(cena.empresa);
    expect(gravado).toMatchObject({
      parcelas: ['1000.00 liquidada 2'],
      encargos: [[PREVISTOS, { ...SEM_ENCARGOS, ...encargos }]],
    });
    expect(gravado).toHaveProperty('classificacoes', {
      multa: 'multa_recebida 20.00',
      juros: 'juros_recebidos 2.00',
    });
    expect(await saldoDe(cena.contaId)).toBe('1022.00');
  });

  it('8: com atraso e sem encargos, liquida; nada é classificado', async () => {
    const cena = await aReceber(app);
    await pagarOk(cena, cena.titulo, { dataEfetiva: DIA_24, ...INTEGRAL });
    const gravado = await livroGravadoNa(cena.empresa);
    expect(gravado).toMatchObject({
      alocacoes: [{ principal: '1000.00', ...SEM_ENCARGOS }],
      titulos: ['liquidado 2'],
      encargos: [[PREVISTOS, SEM_ENCARGOS]],
    });
    expect(gravado).toHaveProperty('classificacoes', {});
  });

  it.each([
    ['um centavo', '0.01', '999.99'],
    ['a metade', '500.00', '500.00'],
  ])('12: %s, com o resto em desconto justificado (D89), liquida', async (_caso, valorPago, desconto) => {
    const cena = await aReceber(app);
    const { baixa, titulo } = await pagarOk(cena, cena.titulo, {
      dataEfetiva: '2026-12-14',
      valorPago,
      desconto,
      justificativa: JUSTIFICATIVA,
    });
    expect([baixa.principal, titulo.status]).toEqual(['1000.00', 'liquidado']);
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      classificacoes: { desconto: `desconto_concedido ${desconto}` },
    });
    expect(await saldoDe(cena.contaId)).toBe(valorPago);
  });

  it('14: vence no sábado: na segunda, sem encargo; na terça, três dias', async () => {
    const cena = await aReceber(app, { parcelas: [{ vencimento: '2026-12-12' }] });
    const parte = { valorPago: '1.00' };
    const segunda = await pagarOk(cena, cena.titulo, { ...parte, dataEfetiva: '2026-12-14' });
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({ encargos: [[SEM_ENCARGOS, SEM_ENCARGOS]] });

    const outra = await aReceber(app, { parcelas: [{ vencimento: '2026-12-12' }] });
    await pagarOk(outra, outra.titulo, { ...INTEGRAL, dataEfetiva: '2026-12-15' });
    const previstos = { multa: '20.00', juros: '1.00', desconto: '0.00' };
    expect(await livroGravadoNa(outra.empresa)).toMatchObject({ encargos: [[previstos, SEM_ENCARGOS]] });
    expect(segunda.titulo.saldo).toBe('999.00');
  });

  it('15: antes do vencimento, sem encargo sugerido', async () => {
    const cena = await aReceber(app);
    await pagarOk(cena, cena.titulo, { ...INTEGRAL, dataEfetiva: '2026-12-01' });
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      livro: [{ data: '2026-12-01' }],
      encargos: [[SEM_ENCARGOS, SEM_ENCARGOS]],
    });
  });

  it('18: a conta negativa recebe e fica positiva', async () => {
    const cena = await aReceber(app, { saldoDaConta: '-300.00' });
    await pagarOk(cena, cena.titulo, { ...INTEGRAL, dataEfetiva: '2026-12-14' });
    expect(await saldoDe(cena.contaId)).toBe('700.00');
  });
});

describe('recusas ao receber, sem gravar nada', () => {
  it('11, 12, 13 e 15: valores e datas', async () => {
    const cena = await aReceber(app);
    const amanha = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA', {
      timeZone: 'America/Sao_Paulo',
    });
    const acimaDoSaldo = { codigo: 'baixa_acima_do_saldo', detalhes: { saldo: '1000.00' } };
    const semCorte = {
      codigo: 'movimentacao_antes_do_corte',
      detalhes: { contaId: cena.contaId, dataSaldoInicial: '2026-01-01' },
    };
    const casos: readonly (readonly [object, object])[] = [
      [{ valorPago: '1023.33' }, acimaDoSaldo],
      [{ valorPago: '10.00', multa: '10.00', desconto: '50.00' }, { codigo: 'desconto_acima_do_principal' }],
      [{ valorPago: '20.00', multa: '20.00' }, { codigo: 'baixa_sem_principal' }],
      [{ ...INTEGRAL, dataEfetiva: amanha }, { codigo: 'data_efetiva_futura' }],
      [{ ...INTEGRAL, dataEfetiva: '2025-12-31' }, semCorte],
    ];
    for (const [extra, esperada] of casos) {
      const corpo = { dataEfetiva: DIA_24, ...extra };
      const recusa = await recusada(cena, { titulo: cena.titulo, corpo });
      expect(recusa).toMatchObject({ status: 422, ...esperada });
    }
  });

  it('13: valor zero → 400 validacao', async () => {
    const cena = await aReceber(app);
    const recusa = await recusada(cena, { titulo: cena.titulo, corpo: { valorPago: '0.00' } });
    expect(recusa).toMatchObject({
      status: 400,
      codigo: 'validacao',
      detalhes: { campos: [{ caminho: 'valorPago' }] },
    });
  });

  it('16: título liquidado ou cancelado → 409 transicao_invalida', async () => {
    const cena = await aReceber(app);
    const corpo = { dataEfetiva: DIA_24, valorPago: '1.00' };
    const recebido = await pagarOk(cena, cena.titulo, { ...INTEGRAL, dataEfetiva: DIA_24 });
    const liquidado = depoisDe(cena.titulo, recebido);
    const cancelado = await tituloAReceber(cena);
    await cancelarTitulo(cancelado.tituloId);
    const invalida = { status: 409, codigo: 'transicao_invalida' };
    expect(await recusada(cena, { titulo: liquidado, corpo })).toMatchObject({
      ...invalida,
      detalhes: { de: 'liquidado' },
    });
    expect(await recusada(cena, { titulo: cancelado, corpo })).toMatchObject({
      ...invalida,
      detalhes: { de: 'cancelado' },
    });
  });

  it('17: parcela liquidada, com outra aberta → 422 parcela_liquidada; a outra recebe', async () => {
    const cena = await aReceber(app, { parcelas: [{}, {}] });
    const integral = { ...INTEGRAL, dataEfetiva: DIA_24 };
    const titulo = depoisDe(cena.titulo, await pagarOk(cena, cena.titulo, integral));
    expect(await recusada(cena, { titulo, corpo: integral })).toMatchObject({
      status: 422,
      codigo: 'parcela_liquidada',
    });
    const segunda = await pagarOk(cena, titulo, { ...integral, parcelaId: titulo.parcelas[1] });
    expect(segunda.titulo.status).toBe('liquidado');
    expect(await saldoDe(cena.contaId)).toBe('2000.00');
  });
});

/** O que decide o mês do título e o dos encargos. */
async function mesesDe(tituloId: string): Promise<unknown> {
  const { rows } = await dono.query<{ meses: unknown }>(
    `select jsonb_build_object(
       'titulo', (select concat_ws(' ', t.competencia, t.valor_total) from titulos t where t.id = $1),
       'rateio', (select jsonb_agg(concat_ws(' ', r.categoria_id, r.valor)) from titulo_rateios r
                   where r.titulo_id = $1),
       'encargos', (select jsonb_agg(distinct concat_ws(' ', m.data_efetiva, g.funcao, c.valor))
                      from parcelas p
                      join movimentacao_alocacoes a on a.parcela_id = p.id
                      join movimentacoes m on m.id = a.movimentacao_id
                      join movimentacao_classificacoes c on c.movimentacao_id = m.id
                      join categorias g on g.id = c.categoria_id
                     where p.titulo_id = $1)) as meses`,
    [tituloId],
  );
  return rows[0]?.meses;
}

describe('competência ≠ caixa', () => {
  it('título de 11/2026 recebido em 12/2026: ele não muda, e os encargos ficam na data da baixa', async () => {
    const cena = await aReceber(app);
    const antes = await mesesDe(cena.titulo.tituloId);
    const encargos = { multa: '20.00', juros: '3.33' };
    await pagarOk(cena, cena.titulo, { dataEfetiva: DIA_24, valorPago: '1023.33', ...encargos });
    const doTitulo = { titulo: '2026-11-01 1000.00', rateio: [`${cena.categoriaId} 1000.00`] };
    expect(antes).toEqual({ ...doTitulo, encargos: null });
    expect(await mesesDe(cena.titulo.tituloId)).toEqual({
      ...doTitulo,
      encargos: [`${DIA_24} juros_recebidos 3.33`, `${DIA_24} multa_recebida 20.00`],
    });
  });
});
