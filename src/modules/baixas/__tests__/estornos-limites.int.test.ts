// S6.7c · multa, juros e desconto depois do estorno, no centavo (cenários 6 a 11 do parecer). As datas são as
// dos outros testes da baixa: vence em 01/12/2026.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { preverOk } from './apoio-da-previa.js';
import { centavosEm, estornarOk, noBanco } from './apoio-do-estorno.js';
import {
  comTeto,
  corpoDe,
  DIA_11,
  DIA_21,
  EM_DIA,
  naVersaoAtual,
  noCentavo,
  novaSala,
  recusaDe,
  semAprovacao,
} from './apoio-do-teto.js';
import { cenaDePagamento, depoisDe, novoTitulo, pagarOk, recusada } from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const SEM_ENCARGOS = { parcelas: [{ valor: '1000.00', vencimento: EM_DIA }] };

describe('multa, juros e desconto deixam de contar', () => {
  it('6 e 7: volta o pago, devolve só o principal, e o limite recomeça', async () => {
    const sala = await novaSala(app);
    const titulo = await novoTitulo(sala);
    const encargos = { multa: '20.00', juros: '3.33' };
    const { baixa } = await pagarOk(sala, titulo, {
      ...encargos,
      valorPago: '1023.33',
      dataEfetiva: DIA_11,
    });
    expect(await centavosEm(sala.contaId)).toBe(897_667n);

    const { estorno, titulos } = await estornarOk(sala, baixa.id, { dataEfetiva: DIA_11 });
    expect(estorno.valor).toBe('1023.33');
    expect(titulos[0]?.parcelas).toMatchObject([{ principalEstornado: '1000.00', valorBaixado: '0.00' }]);
    expect(await centavosEm(sala.contaId)).toBe(1_000_000n);

    const extra = { dataEfetiva: DIA_21 };
    const limiar = { principal: 100_000n, passa: 4_667n, limite: 4_667n, extra };
    await noCentavo(sala, await naVersaoAtual(titulo), limiar);
  });

  it('8: o desconto volta com o principal; vencido o prazo dele, não é mais sugerido', async () => {
    const cena = await cenaDePagamento({}, app);
    const parcelas = [
      { valor: '500.00', vencimento: DIA_11, descontoValor: '50.00', descontoAte: '2026-12-10' },
    ];
    const titulo = await novoTitulo(cena, { total: '500.00', parcelas });
    const corpo = { valorPago: '450.00', desconto: '50.00', dataEfetiva: '2026-12-08' };
    const { baixa } = await pagarOk(cena, titulo, corpo);

    const { estorno, titulos } = await estornarOk(cena, baixa.id, { dataEfetiva: '2026-12-08' });
    expect(estorno.valor).toBe('450.00');
    expect(titulos[0]?.parcelas).toMatchObject([{ principalEstornado: '500.00', valorBaixado: '0.00' }]);
    expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
    const previa = await preverOk(cena, titulo, { dataEfetiva: '2026-12-12' });
    expect(previa).toMatchObject({ valorPago: '500.00', desconto: '0.00' });
  });
});

describe('o limite conta só o que sobrou', () => {
  it('9: estorna A embora B passe do limite sozinha; refazer A só sem encargo novo', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena, SEM_ENCARGOS);
    const a = await pagarOk(cena, titulo, { valorPago: '900.00' });
    await pagarOk(cena, depoisDe(titulo, a), { valorPago: '120.00', juros: '20.00' });

    await estornarOk(cena, a.baixa.id);
    expect((await noBanco(titulo.tituloId)).parcelas).toEqual(['parcial 10000']);

    const atual = await naVersaoAtual(titulo);
    const comJuros = { valorPago: '900.01', juros: '0.01' };
    const recusa = recusaDe({ limite: 2_000n, informado: 2_001n });
    expect(await recusada(cena, { titulo: atual, corpo: comJuros })).toEqual(recusa);
    await pagarOk(cena, atual, { valorPago: '900.00' });
    expect((await noBanco(titulo.tituloId)).status).toBe('liquidado');
  });

  it('10: o teto aprovado volta inteiro', async () => {
    const sala = await novaSala(app);
    const titulo = await novoTitulo(sala, SEM_ENCARGOS);
    await comTeto(sala, titulo, { teto: 6_000n });
    const { baixa } = await pagarOk(sala, await naVersaoAtual(titulo), corpoDe(100_000n, 6_000n));
    await estornarOk(sala, baixa.id);
    const limiar = { principal: 100_000n, passa: 6_000n, limite: 6_000n };
    await noCentavo(sala, await naVersaoAtual(titulo), limiar);
  });

  it('11: sem aprovação, o encargo estornado libera a faixa para a outra parcela', async () => {
    const sala = await novaSala(app);
    const valores = Array.from({ length: 10 }, () => 49_000n);
    const titulo = await semAprovacao(sala, valores);
    const p1 = await pagarOk(sala, titulo, corpoDe(49_000n, 6_000n));
    const p2 = corpoDe(49_000n, 6_000n, { parcelaId: titulo.parcelas[1] });
    const recusa = recusaDe({ limite: 3_999n, informado: 6_000n, total: 502_000n });
    expect(await recusada(sala, { titulo: depoisDe(titulo, p1), corpo: p2 })).toEqual(recusa);
    await estornarOk(sala, p1.baixa.id);
    await pagarOk(sala, await naVersaoAtual(titulo), p2);
    expect(await centavosEm(sala.contaId)).toBe(945_000n);
  });
});
