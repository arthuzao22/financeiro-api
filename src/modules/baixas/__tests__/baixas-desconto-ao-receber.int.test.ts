// S6.F5 (D89) · ao receber, desconto acima do sugerido exige justificativa. Parcela de R$ 1.000,00 com
// desconto de R$ 50,00 até 10/12/2026. `recusada` e `multiplaRecusada` provam que nada foi gravado.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  auditadasEm,
  baixarOk,
  baixarVarias,
  corpoDaMultipla,
  loteRecusado,
  multiplaDe,
  multiplaRecusada,
} from './apoio-da-baixa-multipla.js';
import { baixarComo, preverOk } from './apoio-da-previa.js';
import { aReceber, type CenaDeRecebimento, tituloAReceber } from './apoio-de-recebimento.js';
import { pagando } from './apoio-do-lote.js';
import type { Pagamento } from './apoio-do-nucleo.js';
import {
  cenaDePagamento,
  gravadoNa,
  novoTitulo,
  pagar,
  pagarOk,
  recusada,
  registradaDe,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const PRAZO = '2026-12-10';
const COM_DESCONTO = { descontoValor: '50.00', descontoAte: PRAZO };
/** Dez caracteres, o mínimo. */
const JUSTIFICATIVA = 'Acordo 123';

const cena = async (): Promise<CenaDeRecebimento> => aReceber(app, { parcelas: [COM_DESCONTO] });
const corpoDe = (valorPago: string, desconto: string, dataEfetiva = PRAZO): object => ({
  dataEfetiva,
  valorPago,
  desconto,
});
const exigida = (sugerido: string, informado: string): object => ({
  minimo: 10,
  motivo: 'desconto_acima_do_sugerido',
  sugerido,
  informado,
});

describe('uma parcela', () => {
  it.each([
    ['o sugerido', '950.00', '50.00'],
    ['abaixo do sugerido', '960.00', '40.00'],
  ])('%s: passa sem justificativa', async (_caso, valorPago, desconto) => {
    const sala = await cena();
    const { baixa } = await pagarOk(sala, sala.titulo, corpoDe(valorPago, desconto));
    expect(baixa.principal).toBe('1000.00');
    const [auditada] = await auditadasEm(baixa.id);
    expect(auditada).not.toHaveProperty('justificativa');
  });

  it.each([
    ['um centavo acima', corpoDe('949.99', '50.01'), exigida('50.00', '50.01')],
    ['fora do prazo', corpoDe('950.00', '50.00', '2026-12-11'), exigida('0.00', '50.00')],
    ['parcial', corpoDe('475.00', '25.00'), exigida('0.00', '25.00')],
    ['um centavo recebido', corpoDe('0.01', '999.99'), exigida('50.00', '999.99')],
  ])('%s: 422 sem ela ou com 9 caracteres; com 10, grava na auditoria', async (_caso, corpo, detalhes) => {
    const sala = await cena();
    const { titulo } = sala;
    const recusa = { status: 422, codigo: 'justificativa_obrigatoria', detalhes };
    expect(await recusada(sala, { titulo, corpo })).toEqual(recusa);
    const curta = { ...corpo, justificativa: ' Acordo 12 ' };
    expect(await recusada(sala, { titulo, corpo: curta })).toEqual(recusa);

    const { baixa } = await pagarOk(sala, titulo, { ...corpo, justificativa: ` ${JUSTIFICATIVA} ` });
    expect(await auditadasEm(baixa.id)).toMatchObject([{ justificativa: JUSTIFICATIVA }]);
  });

  it('501 caracteres → 400; quem passa do saldo recebe o erro do saldo; conta depois', async () => {
    const sala = await cena();
    const { titulo } = sala;
    const longa = { ...corpoDe('949.99', '50.01'), justificativa: 'x'.repeat(501) };
    expect(await recusada(sala, { titulo, corpo: longa })).toMatchObject({
      status: 400,
      codigo: 'validacao',
    });
    const acimaDoSaldo = await recusada(sala, { titulo, corpo: corpoDe('1000.00', '50.01') });
    expect(acimaDoSaldo).toMatchObject({ codigo: 'baixa_acima_do_saldo' });
    const semConta = { ...corpoDe('949.99', '50.01'), contaId: titulo.tituloId };
    expect(await recusada(sala, { titulo, corpo: semConta })).toMatchObject({
      codigo: 'justificativa_obrigatoria',
    });
  });

  it('a pagar, nunca exige; se vier, fica na auditoria', async () => {
    const sala = await cenaDePagamento({}, app);
    const corpo = corpoDe('0.01', '999.99');
    const sem = await pagarOk(sala, await novoTitulo(sala), corpo);
    expect((await auditadasEm(sem.baixa.id))[0]).not.toHaveProperty('justificativa');
    const com = await pagarOk(sala, await novoTitulo(sala), { ...corpo, justificativa: 'Curta' });
    expect(await auditadasEm(com.baixa.id)).toMatchObject([{ justificativa: 'Curta' }]);
  });

  it('a mesma chave, depois de 48 h, até sem a justificativa: a mesma baixa, sem nova auditoria', async () => {
    const sala = await cena();
    const { titulo } = sala;
    const chave = novaChave('baixas');
    const corpo = { ...corpoDe('949.99', '50.01'), justificativa: JUSTIFICATIVA };
    const primeira = registradaDe(await pagar(sala, { titulo, corpo }, { chave }));
    const gravado = await gravadoNa(sala);
    for (const outra of [corpo, corpoDe('949.99', '50.01')]) {
      await vencerReserva(chave);
      const repetida = registradaDe(await pagar(sala, { titulo, corpo: outra }, { chave }));
      expect(repetida.baixa).toEqual(primeira.baixa);
    }
    expect(await gravadoNa(sala)).toEqual(gravado);
  });
});

describe('várias parcelas', () => {
  /** Três títulos de uma parcela: 50.01, 50.00 e 60.00 de desconto. */
  async function tresParcelas(sala: CenaDeRecebimento): Promise<Pagamento[]> {
    const outros = [await tituloAReceber(sala, COM_DESCONTO), await tituloAReceber(sala, COM_DESCONTO)];
    const descontos = [5_001n, 5_000n, 6_000n];
    return [sala.titulo, ...outros].map((titulo, i) =>
      pagando(titulo, 0, [100_000n, { desconto: descontos[i] ?? 0n }]),
    );
  }

  it('duas acima: lote_recusado com as duas; uma justificativa serve a todas', async () => {
    const sala = await cena();
    const itens = await tresParcelas(sala);
    const daParcela = (indice: number, informado: string): object => ({
      tituloId: itens[indice]?.titulo,
      parcelaId: itens[indice]?.parcela,
      codigo: 'justificativa_obrigatoria',
      ...exigida('50.00', informado),
    });
    const recusa = loteRecusado(daParcela(0, '50.01'), daParcela(2, '60.00'));
    expect(await multiplaRecusada(sala, corpoDaMultipla(sala, itens))).toEqual(recusa);

    const { baixa } = await baixarOk(sala, itens, { justificativa: JUSTIFICATIVA });
    const auditadas = await auditadasEm(baixa.id);
    expect(auditadas.map(({ justificativa }) => justificativa)).toEqual(Array(3).fill(JUSTIFICATIVA));
  });

  it('a mesma chave devolve a mesma baixa', async () => {
    const sala = await cena();
    const itens = [pagando(sala.titulo, 0, [100_000n, { desconto: 5_001n }])];
    const chave = novaChave('multipla');
    const corpo = corpoDaMultipla(sala, itens, { justificativa: JUSTIFICATIVA });
    const primeira = multiplaDe(await baixarVarias(sala, corpo, { chave }));
    const gravado = await gravadoNa(sala);
    await vencerReserva(chave);
    const repetida = multiplaDe(await baixarVarias(sala, corpoDaMultipla(sala, itens), { chave }));
    expect(repetida.baixa).toEqual(primeira.baixa);
    expect(await gravadoNa(sala)).toEqual(gravado);
  });
});

describe('prévia', () => {
  it('descontoSemJustificativa é o maior aceito sem ela; null ao pagar', async () => {
    const sala = await cena();
    const { titulo } = sala;
    const daData = { dataEfetiva: PRAZO };
    const previa = await preverOk(sala, titulo, daData);
    expect(previa).toMatchObject({ desconto: '50.00', descontoSemJustificativa: '50.00' });
    const parcial = await preverOk(sala, titulo, { ...daData, principal: '999.99' });
    expect(parcial.descontoSemJustificativa).toBe('0.00');
    const vencido = await preverOk(sala, titulo, { dataEfetiva: '2026-12-11' });
    expect(vencido.descontoSemJustificativa).toBe('0.00');
    const aPagar = await novoTitulo(sala);
    expect((await preverOk(sala, aPagar, daData)).descontoSemJustificativa).toBeNull();

    const acima = await baixarComo(sala, titulo, { ...previa, valorPago: '949.99', desconto: '50.01' });
    expect(erroDe(acima).codigo).toBe('justificativa_obrigatoria');
    registradaDe(await baixarComo(sala, titulo, previa));
  });
});
