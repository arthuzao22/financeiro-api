import { describe, expect, it } from 'vitest';
import { FORMATOS_DA_NOTA, planejarNota, type NotaFiscal } from '../nota-fiscal.js';
import { capturarRegra, data } from './apoio.js';

const HOJE = data('2027-03-10');
const PDF = '0190a000-0000-7000-8000-000000000001';
const XML = '0190a000-0000-7000-8000-000000000002';
const OUTRO_PDF = '0190a000-0000-7000-8000-000000000003';

const NOTA: NotaFiscal = {
  numero: '123',
  emitidaEm: data('2027-03-01'),
  codigoVerificacao: 'ABC',
  link: 'https://nfse.exemplo.gov.br/123',
  pdfArquivoId: PDF,
  xmlArquivoId: XML,
};

const MINIMA: NotaFiscal = {
  numero: '9',
  emitidaEm: HOJE,
  codigoVerificacao: null,
  link: null,
  pdfArquivoId: null,
  xmlArquivoId: null,
};

describe('D58: planejarNota', () => {
  it('formatos: pdf → application/pdf; xml → application/xml', () => {
    expect(FORMATOS_DA_NOTA).toEqual({ pdf: 'application/pdf', xml: 'application/xml' });
  });

  it('primeira nota com os dois arquivos: confere os dois, cada um com o formato', () => {
    expect(planejarNota(null, NOTA, HOJE)).toEqual({
      nota: NOTA,
      arquivosNovos: [
        { campo: 'pdfArquivoId', arquivoId: PDF, mime: 'application/pdf' },
        { campo: 'xmlArquivoId', arquivoId: XML, mime: 'application/xml' },
      ],
    });
  });

  it('primeira nota sem arquivos e emitida hoje: aceita, nada a conferir', () => {
    expect(planejarNota(null, MINIMA, HOJE)).toEqual({ nota: MINIMA, arquivosNovos: [] });
  });

  it('nota igual à gravada → null (sem gravar nem auditar)', () => {
    expect(planejarNota(NOTA, { ...NOTA, emitidaEm: data('2027-03-01') }, HOJE)).toBeNull();
  });

  it.each<[string, Partial<NotaFiscal>]>([
    ['número', { numero: '124' }],
    ['data', { emitidaEm: data('2027-03-02') }],
    ['código', { codigoVerificacao: null }],
    ['link', { link: 'https://outro.gov.br' }],
  ])('correção do %s: grava, sem conferir arquivos que não mudaram', (_campo, mudanca) => {
    const pedido = { ...NOTA, ...mudanca };
    expect(planejarNota(NOTA, pedido, HOJE)).toEqual({ nota: pedido, arquivosNovos: [] });
  });

  it('troca do PDF: confere só o novo PDF', () => {
    const pedido = { ...NOTA, pdfArquivoId: OUTRO_PDF };
    expect(planejarNota(NOTA, pedido, HOJE)?.arquivosNovos).toEqual([
      { campo: 'pdfArquivoId', arquivoId: OUTRO_PDF, mime: 'application/pdf' },
    ]);
  });

  it('tirar os arquivos (ausente = nulo): grava sem conferir nada', () => {
    const pedido = { ...NOTA, pdfArquivoId: null, xmlArquivoId: null };
    expect(planejarNota(NOTA, pedido, HOJE)).toEqual({ nota: pedido, arquivosNovos: [] });
  });

  it('o XML vai para o campo do PDF: confere o id contra o formato PDF', () => {
    const pedido = { ...NOTA, pdfArquivoId: XML, xmlArquivoId: null };
    expect(planejarNota(NOTA, pedido, HOJE)?.arquivosNovos).toEqual([
      { campo: 'pdfArquivoId', arquivoId: XML, mime: 'application/pdf' },
    ]);
  });

  it('emissão depois de hoje → 422 nota_fiscal_data_invalida com detalhes.hoje', () => {
    const erro = capturarRegra(() => planejarNota(null, { ...MINIMA, emitidaEm: data('2027-03-11') }, HOJE));
    expect(erro.codigo).toBe('nota_fiscal_data_invalida');
    expect(erro.detalhes).toEqual({ hoje: '2027-03-10' });
  });

  it('a data é conferida antes do "sem mudança" (D58 l)', () => {
    const futura = { ...NOTA, emitidaEm: data('2027-04-01') };
    expect(capturarRegra(() => planejarNota(futura, futura, HOJE)).codigo).toBe('nota_fiscal_data_invalida');
  });
});
