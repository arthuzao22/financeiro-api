import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import { RecusaUnica } from '../services/recusa-unica.js';
import { avaliar, recusasDe } from '../services/recusas-da-baixa.js';
import { RecusasJuntas } from '../services/recusas-juntas.js';

const HOJE = DataDeNegocio.deTexto('2027-03-10');
const AMANHA = DataDeNegocio.deTexto('2027-03-11');
const recusas = [
  { tituloId: 't2', erro: new ErroConflito('estado_alterado', { versao: 4 }) },
  { tituloId: 't1', parcelaId: 'p1', erro: new ErroRegra('baixa_acima_do_saldo', { saldo: '1.00' }) },
];

describe('RecusaUnica', () => {
  it('lança o próprio erro do item, e a data fica para `Baixa.registrar`', () => {
    const unica = new RecusaUnica();
    expect(() => {
      unica.exigirNenhuma(recusas);
    }).toThrow(recusas[0]?.erro);
    expect(() => {
      unica.exigirNenhuma([]);
    }).not.toThrow();
    expect(() => {
      unica.exigirDataDoPedido();
    }).not.toThrow();
  });
});

describe('RecusasJuntas (D82 e)', () => {
  const juntas = new RecusasJuntas();

  it('422 lote_recusado com todas, na ordem recebida e com os campos do erro original', () => {
    expect(() => {
      juntas.exigirNenhuma(recusas);
    }).toThrow(
      expect.objectContaining({
        status: 422,
        codigo: 'lote_recusado',
        detalhes: {
          recusados: [
            { tituloId: 't2', codigo: 'estado_alterado', versao: 4 },
            { tituloId: 't1', parcelaId: 'p1', codigo: 'baixa_acima_do_saldo', saldo: '1.00' },
          ],
        },
      }),
    );
    expect(() => {
      juntas.exigirNenhuma([]);
    }).not.toThrow();
  });

  it('o item vence um campo de mesmo nome no erro', () => {
    const erro = new ErroRegra('regra', { tituloId: 'outro', codigo: 'outro' });
    expect(() => {
      juntas.exigirNenhuma([{ tituloId: 't1', erro }]);
    }).toThrow(expect.objectContaining({ detalhes: { recusados: [{ tituloId: 't1', codigo: 'regra' }] } }));
  });

  it('data futura → 422 direto; hoje passa', () => {
    expect(() => {
      juntas.exigirDataDoPedido(AMANHA, HOJE);
    }).toThrow(expect.objectContaining({ codigo: 'data_efetiva_futura' }));
    expect(() => {
      juntas.exigirDataDoPedido(HOJE, HOJE);
    }).not.toThrow();
  });
});

describe('avaliar', () => {
  it('a recusa de negócio vira item; o erro inesperado sobe', () => {
    const erro = new ErroNaoEncontrado('Título');
    const recusado = avaliar({ tituloId: 't1' }, () => {
      throw erro;
    });
    expect(recusasDe([recusado, avaliar({ tituloId: 't2' }, () => 1)])).toEqual([{ tituloId: 't1', erro }]);
    const defeito = (): void => {
      throw new Error('defeito');
    };
    expect(() => avaliar({ tituloId: 't1' }, defeito)).toThrow('defeito');
  });
});
