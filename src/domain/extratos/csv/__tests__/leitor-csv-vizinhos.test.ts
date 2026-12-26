// Extratos CSV fictícios, inventados para o teste: nenhum banco, conta, pessoa ou valor é real.
import { describe, expect, it } from 'vitest';
import { CONTEXTO, lido, motivos, recusa, valores } from '../../__tests__/apoio.js';
import type { ResultadoDaLeitura } from '../../leitor-de-extrato.js';
import { LeitorCsv } from '../leitor-csv.js';
import type { MapeamentoCsv } from '../mapeamento-csv.js';

const COM_SINAL: MapeamentoCsv = {
  separador: ';',
  decimal: 'virgula',
  formatoDaData: 'dd/mm/aaaa',
  linhaDoCabecalho: 1,
  colunaDaData: 'Data',
  colunasDaDescricao: ['Histórico'],
  colunaDoDocumento: null,
  valor: { modo: 'com_sinal', coluna: 'Valor' },
};
const COM_DC: MapeamentoCsv = {
  ...COM_SINAL,
  valor: { modo: 'com_dc', coluna: 'Valor', colunaDaLetra: 'Tipo' },
};
const DUAS_COLUNAS: MapeamentoCsv = {
  ...COM_SINAL,
  valor: { modo: 'debito_credito', colunaDeDebito: 'Débito', colunaDeCredito: 'Crédito' },
};

const ler = (mapeamento: MapeamentoCsv, ...linhas: string[]): ResultadoDaLeitura =>
  new LeitorCsv(mapeamento).ler(linhas.join('\n'), CONTEXTO);

describe('separador a mais na descrição de todas as linhas, nas três formas de valor', () => {
  it.each([
    ['com sinal', COM_SINAL, 'Data;Histórico;Valor', '10/12/2026;PIX;50;-10,00'],
    ['com D ou C', COM_DC, 'Data;Histórico;Valor;Tipo', '10/12/2026;PIX;50;10,00;D'],
    ['débito', DUAS_COLUNAS, 'Data;Histórico;Débito;Crédito;Saldo', '10/12/2026;PIX;50;10,00;;9,00'],
    ['crédito', DUAS_COLUNAS, 'Data;Histórico;Débito;Crédito;Saldo', '10/12/2026;PIX;50;;10,00;9,00'],
  ])('%s: a coluna que sobra denuncia', (...[, mapeamento, cabecalho, linha]) => {
    expect(recusa(ler(mapeamento, cabecalho, linha, linha))).toEqual([
      'linhas_com_erro',
      '2::colunas_a_mais',
      '3::colunas_a_mais',
    ]);
  });

  it('valor antes da descrição não muda; a linha é recusada mesmo assim', () => {
    const linhas = ['10/12/2026;-1,00;A', '10/12/2026;-2,00;PIX;50'];
    expect(recusa(ler(COM_SINAL, 'Data;Valor;Histórico', ...linhas))).toEqual([
      'linhas_com_erro',
      '3::colunas_a_mais',
    ]);
  });
});

describe('CSV: valor, data e saldo nos limites', () => {
  const simples = (...linhas: string[]): ResultadoDaLeitura =>
    ler(COM_SINAL, 'Data;Histórico;Valor', ...linhas);

  it('cenário 29: o dia do corte e o de hoje entram', () => {
    const linhas = ['30/11', '01/12', '26/12', '27/12'].map((data) => `${data}/2026;X;-1,00`);
    const resultado = lido(simples(...linhas));
    expect(resultado.lancamentos.map(({ linha }) => linha)).toEqual([3, 4]);
    expect(motivos(resultado)).toEqual(['sem_lancamento', 'antes_do_corte', 'data_futura']);
  });

  it('data em outro formato, sem valor, é erro, e não rodapé', () => {
    expect(recusa(simples('20261210;X;', '10.12.2026;X;'))).toEqual([
      'linhas_com_erro',
      '2:data:data_invalida',
      '2:valor:campo_ausente',
      '3:data:data_invalida',
      '3:valor:campo_ausente',
    ]);
  });

  it('com data, "TOTAL ENERGIES" é fornecedor, e não rodapé', () => {
    expect(valores(lido(simples('10/12/2026;TOTAL ENERGIES;-300,00')))).toEqual([-30_000n]);
  });

  it('débito com zero negativo no crédito, e o contrário', () => {
    const linhas = ['10/12/2026;A;(5,00);-0,00', '10/12/2026;B;-0,00;5,00'];
    expect(valores(lido(ler(DUAS_COLUNAS, 'Data;Histórico;Débito;Crédito', ...linhas)))).toEqual([
      -500n,
      500n,
    ]);
  });

  it('cabeçalho depois de texto com quebra de linha entre aspas é achado pela linha do arquivo', () => {
    const linhas = ['"Extrato\nfictício"', 'Data;Histórico;Valor', '10/12/2026;A;-1,00'];
    const resultado = lido(ler({ ...COM_SINAL, linhaDoCabecalho: 3 }, ...linhas));
    expect(resultado.lancamentos).toMatchObject([{ linha: 4, posicao: 3 }]);
  });
});

describe('CSV: o que entrava errado ou sumia', () => {
  it.each([
    {
      motivo: 'linha de saldo',
      cabecalho: 'Data;Histórico;Valor',
      certa: '10/12/2026;A;-1,00',
      deslocada: '10/12/2026;SALDO;DEVEDOR ACORDO;-300,00',
    },
    {
      motivo: 'total',
      cabecalho: 'Histórico;Data;Valor',
      certa: 'A;10/12/2026;-1,00',
      deslocada: 'TOTAL;ENERGIES;10/12/2026;-300,00',
    },
    {
      motivo: 'linha sem valor',
      cabecalho: 'Histórico;Data;Documento;Valor',
      certa: 'A;10/12/2026;;-1,00',
      deslocada: 'PIX;LOJA;10/12/2026;;-300,00',
    },
  ])('pagamento deslocado não é ignorado como $motivo', ({ cabecalho, certa, deslocada }) => {
    expect(ler(COM_SINAL, cabecalho, certa, deslocada).tipo).toBe('recusado');
  });

  it.each([
    [COM_SINAL, 'Data,Histórico,Valor,Observação', '10/12/2026,X,-1,234.56'],
    [COM_DC, 'Data,Histórico,Tipo,Valor,Observação', '10/12/2026,X,D,1,234.56'],
  ])('milhar com vírgula sem aspas em CSV de vírgula não vira 1,00 (%#)', (mapeamento, cabecalho, linha) => {
    const deVirgula: MapeamentoCsv = { ...mapeamento, separador: ',', decimal: 'ponto' };
    expect(ler(deVirgula, cabecalho, linha, linha).tipo).toBe('recusado');
  });
});
