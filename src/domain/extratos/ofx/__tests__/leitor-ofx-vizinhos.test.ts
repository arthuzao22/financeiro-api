// Extratos OFX fictícios, inventados para o teste: nenhum banco, conta, pessoa ou valor é real.
import { describe, expect, it } from 'vitest';
import { CONTEXTO, lido, motivos, recusa, valores } from '../../__tests__/apoio.js';
import type { ResultadoDaLeitura } from '../../leitor-de-extrato.js';
import { LeitorOfx } from '../leitor-ofx.js';

const ler = (conteudo: string): ResultadoDaLeitura =>
  new LeitorOfx().ler(`OFXHEADER:100\n\n<OFX>${conteudo}</OFX>`, CONTEXTO);

const transacao = (valor: string, resto = '', tipo = 'OTHER'): string =>
  `<STMTTRN><TRNTYPE>${tipo}\n<DTPOSTED>20261210\n<TRNAMT>${valor}\n${resto}</STMTTRN>`;
const conta = (numero: string): string => `<BANKACCTFROM><BANKID>999\n<ACCTID>${numero}\n</BANKACCTFROM>`;
const extrato = (conteudo: string, origem = conta('12345-6')): string =>
  `<STMTRS><CURDEF>BRL\n${origem}<BANKTRANLIST>${conteudo}</BANKTRANLIST></STMTRS>`;
const saldo = (conteudo: string): string => `<LEDGERBAL>${conteudo}</LEDGERBAL>`;

describe('OFX com blocos fora da ordem usual', () => {
  it('a conta e a moeda valem mesmo depois dos lançamentos', () => {
    const depois = (moeda: string): string =>
      `<STMTRS>${transacao('-1')}${conta('99999')}<CURDEF>${moeda}</STMTRS>`;
    const resultado = lido(ler(depois('BRL')));
    expect(valores(resultado)).toEqual([-100n]);
    expect(resultado.conta.situacao).toBe('diverge');
    expect(recusa(ler(depois('USD')))).toEqual(['moeda_nao_suportada']);
  });

  it.each([
    ['dentro do saldo', extrato(saldo(transacao('-1')))],
    ['de investimento', `<INVSTMTRS>${transacao('-1')}</INVSTMTRS>${extrato(transacao('-1'))}`],
    ['com a conta sem fechar', extrato(transacao('-1'), '<BANKACCTFROM><ACCTID>12345-6')],
  ])('lançamento %s é recusado', (_nome, conteudo) => {
    expect(recusa(ler(conteudo))).toEqual(['arquivo_malformado']);
  });

  it('o valor depois de um bloco interno é do lançamento; o de um lançamento não passa ao outro', () => {
    const moeda = '<CURRENCY><CURRATE>1<CURSYM>BRL</CURRENCY>';
    const invertida = `<STMTTRN>${moeda}<TRNAMT>-7.00<DTPOSTED>20261211</STMTTRN>`;
    expect(valores(lido(ler(extrato(invertida + transacao('-1')))))).toEqual([-700n, -100n]);
    const semValor = '<STMTTRN><DTPOSTED>20261211</STMTTRN>';
    expect(recusa(ler(extrato(transacao('-1') + semValor)))).toEqual([
      'linhas_com_erro',
      '9:valor:campo_ausente',
    ]);
  });
});

describe('OFX: saldo, sinal, documento e situação', () => {
  it('o saldo do banco nunca vira lançamento, nem o disponível vira saldo', () => {
    const disponivel = '<AVAILBAL><BALAMT>9.00\n<DTASOF>20261220</AVAILBAL>';
    const contabil = saldo('<BALAMT>5.00\n<DTASOF>20261215');
    const resultado = lido(ler(extrato(transacao('-1') + contabil + disponivel)));
    expect(valores(resultado)).toEqual([-100n]);
    expect(resultado.saldoInformado?.valor.centavos).toBe(500n);
    expect(lido(ler(extrato(transacao('-1') + disponivel))).saldoInformado).toBeNull();
  });

  it('NAME e MEMO que juntos dizem saldo são linha de saldo', () => {
    const linhas = transacao('-1') + transacao('900', '<NAME>SALDO\n<MEMO>ANTERIOR\n');
    const resultado = lido(ler(extrato(linhas)));
    expect(valores(resultado)).toEqual([-100n]);
    expect(motivos(resultado)).toEqual(['linha_de_saldo']);
  });

  it('débito zerado não põe em dúvida o sinal dos outros', () => {
    const linhas = transacao('0.00', '', 'DEBIT') + transacao('80.00', '', 'CREDIT');
    expect(valores(lido(ler(extrato(linhas))))).toEqual([8_000n]);
  });

  it('CHECKNUM vem antes de REFNUM', () => {
    const linha = transacao('-1', '<REFNUM>77\n<CHECKNUM>42\n');
    expect(lido(ler(extrato(linha))).lancamentos[0]?.documento).toBe('42');
  });

  it('STATUS sem gravidade: só o código zero é sucesso; aviso do banco não recusa', () => {
    const comStatus = (status: string): ResultadoDaLeitura =>
      ler(`<STATUS>${status}</STATUS>${extrato(transacao('-1'))}`);
    expect(recusa(comStatus('<CODE>2000'))).toEqual(['extrato_com_erro_do_banco']);
    expect(valores(lido(comStatus('<CODE>0')))).toEqual([-100n]);
    expect(valores(lido(comStatus('<CODE>10<SEVERITY>WARN')))).toEqual([-100n]);
  });
});

describe('OFX: o que entrava errado calado', () => {
  it.each(['-1</TRNAMT>000.00', '-1<BR>000.00', '-1<?x?>000.00'])(
    'valor interrompido por uma marca (%s) não vira 1,00',
    (valor) => {
      expect(ler(extrato(transacao(valor))).tipo).toBe('recusado');
    },
  );

  it('contas que só diferem nas letras não são juntadas', () => {
    const duas =
      extrato(transacao('-1'), conta('12345-6 CC')) + extrato(transacao('-9'), conta('12345-6 CP'));
    expect(ler(duas).tipo).toBe('recusado');
  });
});
