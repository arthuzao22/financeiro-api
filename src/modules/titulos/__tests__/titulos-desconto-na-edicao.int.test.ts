// S6.F6 · PATCH /titulos/:id: criar ou aumentar o desconto a receber exige justificativa (D94, RN-17).
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  auditoriasDaEdicao,
  cenaT1,
  type CenaComTitulo,
  corpoUnico,
  editarOk,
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
const JUSTIFICATIVA = 'Desconto combinado com o cliente';
const RECUSA = {
  status: 422,
  codigo: 'justificativa_obrigatoria',
  detalhes: { minimo: 10, motivos: ['desconto_criado_ou_aumentado'] },
};

const comDesconto = (desconto: string, descontoAte = '2027-01-05'): object => ({
  encargos: { multa: '2', jurosAoMes: '1', desconto, descontoAte },
});

/** R$ 1.000,00 numa parcela, sem aprovação, com o que vier em `extra`. */
const cenaDe = async (tipo: string, extra: object = {}): Promise<CenaComTitulo> =>
  cenaT1((ref) => ({ ...corpoUnico(ref, '1000.00', VENCIMENTO), tipo, ...extra }));

describe('desconto ao editar título a receber (D94)', () => {
  it('999,99 em 1.000,00: sem justificativa não grava nada; com ela, vai para a auditoria', async () => {
    const cena = await cenaDe('receber');
    const corpo = comDesconto('999.99');
    expect(await recusada(cena, corpo)).toEqual(RECUSA);
    expect(await recusada(cena, { ...corpo, justificativa: '\u2800'.repeat(20) })).toEqual(RECUSA);

    const depois = await editarOk(cena, { ...corpo, justificativa: JUSTIFICATIVA });
    expect(parcelaEm(depois, 0).encargos.desconto).toBe('999.99');
    const [auditoria] = await auditoriasDaEdicao(cena.t.id);
    expect(auditoria).toMatchObject({
      acao: 'titulo.editar',
      antes: { parcelas: [{ desconto: '0.00' }] },
      depois: { parcelas: [{ desconto: '999.99' }], justificativa: JUSTIFICATIVA },
    });
  });

  it('um centavo ou um dia a mais exige; parcela nova com o mesmo desconto também', async () => {
    const cena = await cenaDe('receber', comDesconto('50.00'));
    const dividida = manual(
      parcela('500.00', VENCIMENTO, parcelaEm(cena.t, 0).id),
      parcela('500.00', '2027-02-10'),
    );
    const casos = [comDesconto('50.01'), comDesconto('50.00', '2027-01-06'), { parcelamento: dividida }];
    for (const corpo of casos) expect(await recusada(cena, corpo)).toEqual(RECUSA);
  });

  it('outra edição, encurtar, diminuir e tirar passam sem justificativa', async () => {
    const cena = await cenaDe('receber', comDesconto('50.00'));
    const casos = [
      { descricao: 'Outra' },
      comDesconto('50.00', '2027-01-04'),
      comDesconto('49.99', '2027-01-04'),
      { encargos: null },
    ];
    let { t } = cena;
    for (const corpo of casos) t = await editarOk(cena, corpo, t);
    expect(parcelaEm(t, 0).encargos.desconto).toBe('0.00');
  });

  it('título a pagar sem aprovação segue como era', async () => {
    const cena = await cenaDe('pagar');
    const depois = await editarOk(cena, comDesconto('999.99'));
    expect(parcelaEm(depois, 0).encargos.desconto).toBe('999.99');
  });
});
