// S6.F7 · PATCH /titulos/:id: reduzir o valor de título a receber exige justificativa (D96, RN-17).
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  auditoriasDaEdicao,
  cenaT1,
  type CenaComTitulo,
  corpoUnico,
  editarOk,
  iguais,
  manual,
  parcela,
  parcelaEm,
  recusada,
} from './apoio-de-edicao.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const VENCIMENTO = '2027-01-10';
const JUSTIFICATIVA = 'Valor lançado errado na origem';
const recusaPor = (...motivos: readonly string[]): object => ({
  status: 422,
  codigo: 'justificativa_obrigatoria',
  detalhes: { minimo: 10, motivos },
});
const RECUSA = recusaPor('valor_reduzido');

/** R$ 1.000,00 numa parcela, sem aprovação, com o que vier em `extra`. */
const cenaDe = async (tipo: string, extra: object = {}): Promise<CenaComTitulo> =>
  cenaT1((ref) => ({ ...corpoUnico(ref, '1000.00', VENCIMENTO), tipo, ...extra }));

const comValor = ({ t }: CenaComTitulo, valor: string): object => ({
  parcelamento: manual(parcela(valor, VENCIMENTO, parcelaEm(t, 0).id)),
});

describe('valor ao editar título a receber (D96)', () => {
  it('1.000,00 → 0,01: sem justificativa não grava nada; com ela, vai para a auditoria', async () => {
    const cena = await cenaDe('receber');
    const corpo = comValor(cena, '0.01');
    expect(await recusada(cena, corpo)).toEqual(RECUSA);
    expect(await recusada(cena, { ...corpo, justificativa: 'x'.repeat(9) })).toEqual(RECUSA);

    const depois = await editarOk(cena, { ...corpo, justificativa: ` ${JUSTIFICATIVA} ` });
    expect(depois.valorTotal).toBe('0.01');
    const [auditoria] = await auditoriasDaEdicao(cena.t.id);
    expect(auditoria).toMatchObject({
      acao: 'titulo.editar',
      antes: { valorTotal: '1000.00' },
      depois: { valorTotal: '0.01', justificativa: JUSTIFICATIVA },
    });
  });

  it('um centavo a menos exige; corrigir para mais e redividir o mesmo total, não', async () => {
    const cena = await cenaDe('receber');
    expect(await recusada(cena, comValor(cena, '999.99'))).toEqual(RECUSA);
    const maior = await editarOk(cena, comValor(cena, '1000.01'));
    const dividido = await editarOk(cena, { parcelamento: iguais('1000.01', 3) }, maior);
    expect(dividido.valorTotal).toBe('1000.01');
  });

  it('tirar uma parcela exige quando o total cai', async () => {
    const cena = await cenaDe('receber', { parcelamento: iguais('1000.00', 2) });
    expect(await recusada(cena, comValor(cena, '500.00'))).toEqual(RECUSA);
    const depois = await editarOk(cena, comValor(cena, '1000.00'));
    expect(depois.valorTotal).toBe('1000.00');
  });

  it('com desconto novo no mesmo pedido, os dois motivos vêm juntos', async () => {
    const cena = await cenaDe('receber');
    const encargos = { multa: '0', jurosAoMes: '0', desconto: '10.00', descontoAte: '2027-01-05' };
    const corpo = { ...comValor(cena, '900.00'), encargos };
    expect(await recusada(cena, corpo)).toEqual(recusaPor('desconto_criado_ou_aumentado', 'valor_reduzido'));
  });

  it('título a pagar sem aprovação segue como era', async () => {
    const cena = await cenaDe('pagar');
    const depois = await editarOk(cena, comValor(cena, '0.01'));
    expect(depois.valorTotal).toBe('0.01');
  });
});
