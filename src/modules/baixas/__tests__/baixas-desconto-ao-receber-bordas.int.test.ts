// S6.F5 (D89) · bordas da justificativa no desconto ao receber: recusas misturadas na múltipla, o texto,
// a baixa parcial estornada, a chave repetida e o pedido de excesso. Parcela de R$ 1.000,00 com desconto de
// R$ 50,00 até 10/12/2026.
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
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
import { preverOk } from './apoio-da-previa.js';
import { aReceber, type CenaDeRecebimento, tituloAReceber } from './apoio-de-recebimento.js';
import { FANTASMA } from './apoio-do-comprovante.js';
import { estornarOk } from './apoio-do-estorno.js';
import { pagando, parcelaDe } from './apoio-do-lote.js';
import { DESNECESSARIO, pedidoRecusado } from './apoio-do-pedido-de-excesso.js';
import { naVersaoAtual, novaSala, semAprovacao } from './apoio-do-teto.js';
import {
  depoisDe,
  gravadoNa,
  pagar,
  pagarOk,
  recusada,
  registradaDe,
  type TituloDaCena,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const PRAZO = '2026-12-10';
const COM_DESCONTO = { descontoValor: '50.00', descontoAte: PRAZO };
const JUSTIFICATIVA = 'Acordo 123';
/** Um centavo acima do sugerido. */
const ACIMA = { dataEfetiva: PRAZO, valorPago: '949.99', desconto: '50.01' };

const cena = async (): Promise<CenaDeRecebimento> => aReceber(app, { parcelas: [COM_DESCONTO] });
const exigida = (sugerido: string, informado: string): object => ({
  minimo: 10,
  motivo: 'desconto_acima_do_sugerido',
  sugerido,
  informado,
});

it('múltipla: a falta de justificativa sai com as outras recusas, na ordem do corpo; com ela, só as outras', async () => {
  const [sala, alheia] = [await cena(), await cena()];
  const novo = async (): Promise<TituloDaCena> => tituloAReceber(sala, COM_DESCONTO);
  const [bom, demais, velho, trocado] = [await novo(), await novo(), await novo(), await novo()];
  const inteiro = await tituloAReceber(sala, COM_DESCONTO, {});
  const quitada = await pagarOk(sala, inteiro, { dataEfetiva: PRAZO, valorPago: '1000.00' });
  const comQuitada = depoisDe(inteiro, quitada);
  const itens = [
    pagando(sala.titulo, 0, [100_000n, { desconto: 5_001n }]),
    pagando(demais, 0, [100_001n, { desconto: 6_000n }]),
    pagando({ ...velho, versao: 9 }, 0, [100_000n, { desconto: 6_000n }]),
    pagando(bom, 0, [100_000n, { desconto: 5_000n }]),
    pagando(comQuitada, 0, [100_000n, { desconto: 6_000n }]),
    pagando(comQuitada, 1, [100_000n, { desconto: 1n }]),
    { ...pagando(trocado, 0, [100_000n, { desconto: 6_000n }]), parcela: FANTASMA },
    pagando(alheia.titulo, 0, [100_000n, { desconto: 6_000n }]),
  ];
  const na = (titulo: TituloDaCena, indice = 0): object => ({
    tituloId: titulo.tituloId,
    parcelaId: parcelaDe(titulo, indice),
  });
  const codigo = 'justificativa_obrigatoria';
  const semTexto = { ...na(sala.titulo), codigo, ...exigida('50.00', '50.01') };
  const semTextoNaSegunda = { ...na(comQuitada, 1), codigo, ...exigida('0.00', '0.01') };
  const doSaldo = { ...na(demais), codigo: 'baixa_acima_do_saldo', saldo: '1000.00' };
  const daVersao = { tituloId: velho.tituloId, codigo: 'estado_alterado', versao: velho.versao };
  const daQuitada = { ...na(comQuitada), codigo: 'parcela_liquidada' };
  const depois = [
    { tituloId: trocado.tituloId, parcelaId: FANTASMA, codigo: 'nao_encontrado', recurso: 'Parcela' },
    { tituloId: alheia.titulo.tituloId, codigo: 'nao_encontrado', recurso: 'Título' },
  ];

  const sem = await multiplaRecusada(sala, corpoDaMultipla(sala, itens));
  expect(sem).toEqual(loteRecusado(semTexto, doSaldo, daVersao, daQuitada, semTextoNaSegunda, ...depois));
  const com = corpoDaMultipla(sala, itens, { justificativa: JUSTIFICATIVA });
  expect(await multiplaRecusada(sala, com)).toEqual(loteRecusado(doSaldo, daVersao, daQuitada, ...depois));

  const boas = [0, 3, 5].flatMap((indice) => itens[indice] ?? []);
  const { baixa } = await baixarOk(sala, boas, { justificativa: JUSTIFICATIVA });
  expect(await auditadasEm(baixa.id)).toHaveLength(3);
});

describe('o texto da justificativa', () => {
  it.each([
    ['dez emojis', '😀'.repeat(10), '😀'.repeat(10)],
    ['invisíveis no meio somem', 'Acor\u200bdo \u202e123\ufeff', JUSTIFICATIVA],
    ['acento em dois códigos vira um', 'Acorda\u0303o 12', 'Acordão 12'],
    ['quebra de linha fica', ' Acordo\n1234 ', 'Acordo\n1234'],
  ])('%s: aceita e grava como fica', async (_caso, justificativa, gravada) => {
    const sala = await cena();
    const { baixa } = await pagarOk(sala, sala.titulo, { ...ACIMA, justificativa });
    expect(await auditadasEm(baixa.id)).toMatchObject([{ justificativa: gravada }]);
  });

  it('vazia, só espaços, só invisíveis ou com nove depois de limpa: 422; de controle ou outro tipo: 400', async () => {
    const sala = await cena();
    const { titulo } = sala;
    const curtas = ['', ' '.repeat(12), '\u00a0\u3000'.repeat(6), '\u200b'.repeat(12), '😀'.repeat(9)];
    for (const justificativa of [...curtas, 'Acordo 12\u200b\u2060', 'a\u0301'.repeat(9)]) {
      const recusa = await recusada(sala, { titulo, corpo: { ...ACIMA, justificativa } });
      const detalhes = exigida('50.00', '50.01');
      expect(recusa, JSON.stringify(justificativa)).toEqual({
        status: 422,
        codigo: 'justificativa_obrigatoria',
        detalhes,
      });
    }
    for (const justificativa of [
      'Acordo\u0007 1234',
      'Acordo\u2028 1234',
      '😀'.repeat(501),
      null,
      1234567890,
    ]) {
      const recusa = await recusada(sala, { titulo, corpo: { ...ACIMA, justificativa } });
      expect(recusa, JSON.stringify(justificativa)).toMatchObject({ status: 400, codigo: 'validacao' });
    }
  });
});

it('o sugerido some com a baixa parcial e volta quando ela é estornada', async () => {
  const sala = await cena();
  const semTexto = { dataEfetiva: PRAZO, valorPago: '550.00', desconto: '50.00' };
  const parcial = await pagarOk(sala, sala.titulo, { dataEfetiva: PRAZO, valorPago: '400.00' });
  const comParcial = depoisDe(sala.titulo, parcial);
  expect(await preverOk(sala, comParcial, { dataEfetiva: PRAZO })).toMatchObject({
    saldo: '600.00',
    descontoSemJustificativa: '0.00',
  });
  expect(await recusada(sala, { titulo: comParcial, corpo: semTexto })).toEqual({
    status: 422,
    codigo: 'justificativa_obrigatoria',
    detalhes: exigida('0.00', '50.00'),
  });

  await estornarOk(sala, parcial.baixa.id);
  const titulo = await naVersaoAtual(sala.titulo);
  expect(await preverOk(sala, titulo, { dataEfetiva: PRAZO })).toMatchObject({
    saldo: '1000.00',
    descontoSemJustificativa: '50.00',
  });
  expect(await recusada(sala, { titulo, corpo: ACIMA })).toMatchObject({
    detalhes: exigida('50.00', '50.01'),
  });
  const { baixa } = await pagarOk(sala, titulo, { ...semTexto, valorPago: '950.00' });
  expect(baixa.principal).toBe('1000.00');
});

describe('a chave repetida com outra justificativa', () => {
  const OUTRA = 'Outro motivo, escrito depois';

  it('uma parcela: 409 com a reserva viva; vencida, a baixa e o texto da primeira', async () => {
    const sala = await cena();
    const { titulo } = sala;
    const chave = novaChave('baixas');
    const com = (justificativa: string): object => ({ ...ACIMA, justificativa });
    const primeira = registradaDe(await pagar(sala, { titulo, corpo: com(JUSTIFICATIVA) }, { chave }));
    const gravado = await gravadoNa(sala);
    const conflito = await recusada(sala, { titulo, corpo: com(OUTRA) }, { chave });
    expect(conflito).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    await vencerReserva(chave);
    const repetida = registradaDe(await pagar(sala, { titulo, corpo: com(OUTRA) }, { chave }));
    expect(repetida.baixa).toEqual(primeira.baixa);
    expect(await gravadoNa(sala)).toEqual(gravado);
    expect(await auditadasEm(primeira.baixa.id)).toMatchObject([{ justificativa: JUSTIFICATIVA }]);
  });

  it('várias parcelas: o mesmo', async () => {
    const sala = await cena();
    const itens = [pagando(sala.titulo, 0, [100_000n, { desconto: 5_001n }])];
    const chave = novaChave('multipla');
    const com = (justificativa: string): object => corpoDaMultipla(sala, itens, { justificativa });
    const primeira = multiplaDe(await baixarVarias(sala, com(JUSTIFICATIVA), { chave }));
    const conflito = await baixarVarias(sala, com(OUTRA), { chave });
    expect([conflito.status, erroDe(conflito).codigo]).toEqual([409, 'idempotencia_conflito']);
    await vencerReserva(chave);
    const repetida = multiplaDe(await baixarVarias(sala, com(OUTRA), { chave }));
    expect(repetida.baixa).toEqual(primeira.baixa);
    expect(await auditadasEm(primeira.baixa.id)).toMatchObject([{ justificativa: JUSTIFICATIVA }]);
  });
});

it('o pedido de excesso não aceita o campo', async () => {
  const sala = await novaSala(app);
  const titulo = await semAprovacao(sala, [100_000n]);
  const corpo = { valorPago: '1000.00' };
  expect(await pedidoRecusado(sala, { titulo, corpo })).toMatchObject(DESNECESSARIO);
  const recusa = await pedidoRecusado(sala, { titulo, corpo: { ...corpo, justificativa: JUSTIFICATIVA } });
  expect(recusa).toMatchObject({ status: 400, codigo: 'validacao' });
  const { campos } = z.object({ campos: z.array(z.unknown()) }).parse(recusa.detalhes);
  expect(JSON.stringify(campos)).toContain('justificativa');
});
