// Extratos OFX fictícios, inventados para o teste: nenhum banco, conta, pessoa ou valor é real.
import { describe, expect, it } from 'vitest';
import {
  centavos,
  CINCO_MB,
  CONTEXTO,
  dia,
  lido,
  motivos,
  PRAZO_DO_HOSTIL_MS,
  recusa,
  valores,
} from '../../__tests__/apoio.js';
import type { ResultadoDaLeitura } from '../../leitor-de-extrato.js';
import { LeitorOfx } from '../leitor-ofx.js';

const ler = (texto: string, contexto = CONTEXTO): ResultadoDaLeitura => new LeitorOfx().ler(texto, contexto);

interface Campos {
  readonly valor: string;
  readonly tipo?: string;
  readonly data?: string;
  readonly resto?: string;
}

const transacao = ({ valor, tipo = 'OTHER', data = '20261210', resto = '' }: Campos): string =>
  `<STMTTRN>\n<TRNTYPE>${tipo}\n<DTPOSTED>${data}\n<TRNAMT>${valor}\n${resto}\n</STMTTRN>`;

const extrato = (transacoes: string, conta = '12345-6', resto = ''): string =>
  `<STMTRS>\n<CURDEF>BRL\n<BANKACCTFROM>\n<BANKID>999\n<ACCTID>${conta}\n</BANKACCTFROM>\n` +
  `<BANKTRANLIST>\n${transacoes}\n</BANKTRANLIST>\n${resto}</STMTRS>`;

const arquivo = (conteudo: string): string => `OFXHEADER:100\nCHARSET:1252\n\n<OFX>\n${conteudo}\n</OFX>\n`;

/** Um arquivo com uma conta só. */
const comTransacoes = (...transacoes: Campos[]): string =>
  arquivo(extrato(transacoes.map(transacao).join('\n')));

const OFX_2 = `<?xml version="1.0" encoding="UTF-8"?><?OFX OFXHEADER="200" VERSION="211" SECURITY="NONE"?>
<OFX><SIGNONMSGSRSV1><SONRS>
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS></SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL</CURDEF>
<BANKACCTFROM><BANKID>999</BANKID><BRANCHID>0001</BRANCHID>
<ACCTID>12345-6</ACCTID></BANKACCTFROM><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261210120000[-3:BRT]</DTPOSTED><TRNAMT>-12,90</TRNAMT>
<FITID>F1</FITID><CHECKNUM>000</CHECKNUM><REFNUM>77</REFNUM>
<NAME>TARIFA</NAME><MEMO>Tarifa A &amp; B</MEMO></STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>1300.00</BALAMT><DTASOF>20261215</DTASOF></LEDGERBAL>
<AVAILBAL><BALAMT>9.00</BALAMT><DTASOF>20261216</DTASOF></AVAILBAL></STMTRS>
</STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe('OFX lido', () => {
  it('cenário 1: na 1.x o campo não fecha', () => {
    const { lancamentos } = lido(ler(comTransacoes({ valor: '-12.90', resto: '<FITID>A1\n<MEMO>TARIFA' })));
    expect(lancamentos).toEqual([
      {
        linha: 12,
        posicao: 1,
        data: dia('2026-12-10'),
        valor: centavos(-1_290n),
        descricao: 'TARIFA',
        documento: null,
        fitid: 'A1',
        avisos: [],
      },
    ]);
  });

  it('cenário 2: na 2.x o campo fecha, com conta, documento e saldo', () => {
    const { lancamentos, conta, saldoInformado } = lido(ler(OFX_2));
    expect(lancamentos).toMatchObject([
      { valor: centavos(-1_290n), descricao: 'Tarifa A & B', documento: '77', fitid: 'F1' },
    ]);
    const doArquivo = { banco: '999', agencia: '0001', numero: '12345-6', tipo: null };
    expect(conta).toEqual({ situacao: 'confere', doArquivo, outras: [] });
    expect(saldoInformado).toEqual({ valor: centavos(130_000n), data: dia('2026-12-15') });
  });

  it('cenário 7: débito positivo com outras linhas negativas entra como veio, com aviso', () => {
    const { lancamentos } = lido(
      ler(
        comTransacoes(
          { valor: '50.00', tipo: 'DEBIT' },
          { valor: '-1.00', tipo: 'DEBIT' },
          { valor: '-2', tipo: 'CREDIT' },
        ),
      ),
    );
    expect(lancamentos.map(({ valor, avisos }) => [valor.centavos, avisos.length])).toEqual([
      [5_000n, 1],
      [-100n, 0],
      [-200n, 1],
    ]);
  });

  it('cenários 9, 10 e 29: ignora zero, saldo, véspera do corte e futuro; corte e hoje entram', () => {
    const contexto = { ...CONTEXTO, corte: dia('2026-12-10') };
    const resultado = lido(
      ler(
        comTransacoes(
          { valor: '0.00' },
          { valor: '1000.00', resto: '<MEMO>SALDO ANTERIOR' },
          { valor: '-300.00', resto: '<MEMO>SALDO DEVEDOR ACORDO' },
          { valor: '-1.00', data: '20261209' },
          { valor: '-2.00', data: '20261210' },
          { valor: '-3.00', data: '20261226' },
          { valor: '-4.00', data: '20261227' },
        ),
        contexto,
      ),
    );
    expect(valores(resultado)).toEqual([-30_000n, -200n, -300n]);
    expect(motivos(resultado)).toEqual(['valor_zero', 'linha_de_saldo', 'antes_do_corte', 'data_futura']);
    expect(resultado.ignoradas.map(({ posicao }) => posicao)).toEqual([1, 2, 4, 7]);
  });

  it('cenário 13: diz se a conta do arquivo é a escolhida, sem recusar', () => {
    const texto = comTransacoes({ valor: '-1.00' });
    const situacao = (numero: string): string =>
      lido(ler(texto, { ...CONTEXTO, conta: { tipo: 'banco', agencia: null, numero } })).conta.situacao;
    expect(situacao('12345')).toBe('confere');
    expect(situacao('99999')).toBe('diverge');
  });

  it('cenário 14: com duas contas, lê só a escolhida e lista a outra', () => {
    const outra = extrato(transacao({ valor: '-9.00' }), '88888-0');
    const minha = extrato(transacao({ valor: '-1.00' }));
    const resultado = lido(ler(arquivo(`${outra}\n${minha}\n${minha}`)));
    expect(valores(resultado)).toEqual([-100n, -100n]);
    expect(resultado.conta.outras).toEqual([{ banco: '999', agencia: null, numero: '88888-0', tipo: null }]);
  });

  it('junta NAME e MEMO, sem repetir; aceita as entidades numéricas e deixa o resto literal', () => {
    const descricoes = lido(
      ler(
        comTransacoes(
          { valor: '-1', resto: '<NAME>PIX\n<MEMO>LOJA A' },
          { valor: '-1', resto: '<NAME>PIX ENVIADO LOJA\n<MEMO>pix enviado' },
          { valor: '-1', resto: '<MEMO>A & B &#67; &#x44; &amp;lt; &nbsp; &#0; &#xD800; &#x110000;' },
        ),
      ),
    ).lancamentos.map(({ descricao }) => descricao);
    expect(descricoes).toEqual([
      'PIX LOJA A',
      'PIX ENVIADO LOJA',
      'A & B C D &lt; &nbsp; &#0; &#xD800; &#x110000;',
    ]);
  });

  it('saldo ilegível é aviso; vale o mais recente dos legíveis', () => {
    const saldos = ['<BALAMT>1\n<DTASOF>20261201', '<BALAMT>2\n<DTASOF>20261220', '<BALAMT>x\n<DTASOF>0'];
    const texto = saldos.map((saldo) => `<LEDGERBAL>${saldo}</LEDGERBAL>`).join('');
    const resultado = lido(ler(arquivo(extrato(transacao({ valor: '-1' }), '12345-6', texto))));
    expect(resultado.saldoInformado).toEqual({ valor: centavos(200n), data: dia('2026-12-20') });
    expect(resultado.avisos).toEqual(['saldo_informado_ilegivel']);
  });
});

describe('OFX recusado', () => {
  it('cenário 8: só débito e crédito positivos', () => {
    const texto = comTransacoes({ valor: '50.00', tipo: 'DEBIT' }, { valor: '80.00', tipo: 'CREDIT' });
    expect(recusa(ler(texto))).toEqual(['sinal_nao_confiavel']);
  });

  it('o sinal da linha de saldo não torna os outros confiáveis', () => {
    const saldo = { valor: '-30.00', resto: '<MEMO>SALDO ANTERIOR' };
    expect(recusa(ler(comTransacoes({ valor: '50.00', tipo: 'DEBIT' }, saldo)))).toEqual([
      'sinal_nao_confiavel',
    ]);
  });

  const UMA = extrato(transacao({ valor: '-1' }));
  it.each([
    ['cenário 15: sem </OFX>', `<OFX>${UMA}`, 'arquivo_incompleto'],
    ['cortado no meio', arquivo(UMA).slice(0, 150), 'arquivo_incompleto'],
    ['não é OFX', 'data;valor\n10/12/2026;1,00', 'formato_nao_reconhecido'],
    ['DOCTYPE', `<!doctype x [<!ENTITY a "b">]>${arquivo(UMA)}`, 'arquivo_com_entidades'],
    ['ENTITY', arquivo(`<!ENTITY a "b">${UMA}`), 'arquivo_com_entidades'],
    ['comentário', arquivo(`<!-- ${UMA} -->`), 'marcacao_nao_suportada'],
    ['CDATA', arquivo(UMA.replace('<TRNTYPE>', '<MEMO><![CDATA[x]]><TRNTYPE>')), 'marcacao_nao_suportada'],
    ['cartão', arquivo('<CCSTMTRS></CCSTMTRS>'), 'extrato_de_cartao'],
    ['outra moeda', arquivo(UMA.replace('BRL', 'USD')), 'moeda_nao_suportada'],
    [
      'erro do banco',
      arquivo(`<STATUS><CODE>2000<SEVERITY>ERROR</STATUS>${UMA}`),
      'extrato_com_erro_do_banco',
    ],
    ['sem conta nenhuma', arquivo(''), 'sem_lancamentos'],
    ['sem lançamento', arquivo(extrato('')), 'sem_lancamentos'],
    ['lançamento fora do extrato', arquivo(transacao({ valor: '-1' })), 'arquivo_malformado'],
    ['lançamento sem fechar', arquivo(UMA.replace('</STMTTRN>', '')), 'arquivo_malformado'],
    ['lançamento dentro de outro', arquivo(UMA.replace('</STMTTRN>', '<STMTTRN>')), 'arquivo_malformado'],
  ])('%s', (_nome, texto, codigo) => {
    expect(recusa(ler(texto))).toEqual([codigo]);
  });

  it('cenário 14: várias contas sem nenhuma, ou com mais de uma, que confere', () => {
    const duas = (uma: string, outra: string): string =>
      arquivo([uma, outra].map((conta) => extrato(transacao({ valor: '-1' }), conta)).join(''));
    const contexto = { ...CONTEXTO, conta: { ...CONTEXTO.conta, agencia: null, numero: '12345' } };
    expect(recusa(ler(duas('777', '888'), contexto))).toEqual(['varias_contas_no_arquivo']);
    expect(recusa(ler(duas('12345-6', '12345-7'), contexto))).toEqual(['varias_contas_no_arquivo']);
  });

  it('valor e data ilegíveis recusam tudo, com linha, campo e código, sem o conteúdo', () => {
    const ruim = { valor: '1.234', data: 'SEGREDO' };
    const resultado = ler(comTransacoes({ valor: '-1' }, ruim, { valor: '' }));
    expect(recusa(resultado)).toEqual([
      'linhas_com_erro',
      '20:data:data_invalida',
      '21:valor:valor_invalido',
      '27:valor:campo_ausente',
    ]);
    expect(JSON.stringify(resultado)).not.toMatch(/SEGREDO|1\.234/);
  });

  it('campo repetido, longo demais ou em outra moeda é erro da linha', () => {
    const longo = 'x'.repeat(2_001);
    const texto = comTransacoes(
      { valor: '-1', resto: '<TRNAMT>-2' },
      { valor: '-1', resto: `<MEMO>${longo}\n<FITID>${longo.slice(0, 256)}` },
      { valor: '-1', resto: '<CURRENCY><CURRATE>5<CURSYM>USD</CURRENCY>' },
    );
    expect(recusa(ler(texto)).map((erro) => erro.replace(/^\d+:/, ''))).toEqual([
      'linhas_com_erro',
      'valor:campo_repetido',
      'descricao:campo_longo_demais',
      'fitid:campo_longo_demais',
      'valor:moeda_nao_suportada',
    ]);
  });

  it('mostra no máximo 20 erros', () => {
    const ruins = Array.from({ length: 30 }, () => ({ valor: 'x' }));
    expect(recusa(ler(comTransacoes(...ruins)))).toHaveLength(21);
  });
});

describe('OFX: dinheiro que entraria errado ou sumiria calado', () => {
  const UMA = transacao({ valor: '-1' });
  const comTipo = (tipo: string): string =>
    extrato(UMA).replace('</BANKACCTFROM>', `<ACCTTYPE>${tipo}\n</BANKACCTFROM>`);

  it('corrente e poupança com o mesmo número são duas contas', () => {
    const texto = arquivo(comTipo('CHECKING') + comTipo('SAVINGS'));
    expect(recusa(ler(texto))).toEqual(['varias_contas_no_arquivo']);
    expect(valores(lido(ler(arquivo(comTipo('CHECKING') + comTipo('checking')))))).toEqual([-100n, -100n]);
  });

  it('extrato sem conta ao lado de outro é recusado; sozinho, a conta não é informada', () => {
    const semConta = extrato(UMA, '');
    expect(recusa(ler(arquivo(extrato(UMA) + semConta)))).toEqual(['extrato_sem_conta']);
    expect(recusa(ler(arquivo(semConta + semConta)))).toEqual(['extrato_sem_conta']);
    expect(lido(ler(arquivo(semConta))).conta.situacao).toBe('nao_informada');
  });

  it('valor ou data que continua na linha seguinte é erro', () => {
    const texto = comTransacoes({ valor: '-1\n000.00' }, { valor: '-1', data: '20261210\n11' });
    expect(recusa(ler(texto))).toEqual([
      'linhas_com_erro',
      '15:valor:valor_invalido',
      '21:data:data_invalida',
    ]);
  });

  it('descrição que continua na linha seguinte, ou em outro MEMO, é juntada', () => {
    const resto = '<MEMO>PIX\n  LOJA\n\n<MEMO>FILIAL 2';
    expect(lido(ler(comTransacoes({ valor: '-1', resto }))).lancamentos[0]?.descricao).toBe(
      'PIX LOJA FILIAL 2',
    );
  });

  it.each(['<3>', '<>', '< MEMO>x', '<MEMO', 'A < B'])('marca que não se lê (%s) é recusada', (resto) => {
    expect(recusa(ler(comTransacoes({ valor: '-1', resto })))).toEqual(['arquivo_malformado']);
  });

  it('marca desconhecida, mas legível, é pulada', () => {
    const resto = '<INTU.BID>1\n<X-BANCO:A_B>2\n<VAZIA/>\n<MEMO>A<SIC>12<INTU.X>3<PAYEEID>4\n<NAME >A';
    expect(valores(lido(ler(comTransacoes({ valor: '-1', resto }))))).toEqual([-100n]);
  });

  it.each([
    ['CURDEF', '<CURDEF>BRL', '<CURDEF>BRL\n<CURDEF>BRL'],
    ['ACCTID', '<ACCTID>12345-6', '<ACCTID>12345-6\n<ACCTID>99999'],
    ['BANKACCTFROM', '</BANKACCTFROM>', '</BANKACCTFROM><BANKACCTFROM><ACCTID>9</BANKACCTFROM>'],
  ])('%s repetido é recusado', (_nome, original, repetido) => {
    expect(recusa(ler(arquivo(extrato(UMA).replace(original, repetido))))).toEqual(['arquivo_malformado']);
  });

  it.each([
    '<MEMO>PIX <JOAO DA SILVA> NF 55',
    '<MEMO>PIX <JOAO DA SILVA>',
    '<MEMO>PIX <JOAO> NF 55',
    '<MEMO>PIX <JOAO/>\nNF 55',
    '<MEMO>PIX <?x?> NF 55',
    '<MEMO>PIX <!x> NF 55',
    '<NAME>PIX</NAME> NF 55',
    '<MEMO>PIX</OUTRA>NF 55',
    '<CHECKNUM 9>',
    '<MEMO>A\n<CURRENCY>5<CURSYM>BRL</CURRENCY>',
  ])('texto solto no lançamento (%s) recusa o arquivo', (resto) => {
    expect(recusa(ler(comTransacoes({ valor: '-1', resto })))).toEqual(['arquivo_malformado']);
  });

  it('fora do lançamento aberto, instrução, atributo e sobra depois do fim não atrapalham', () => {
    const texto = arquivo(extrato(UMA)).replace('<OFX>', '<?OFX A="1"?>\n<OFX xmlns="x">');
    expect(valores(lido(ler(`${texto}\u001a`)))).toEqual([-100n]);
  });

  it('moeda estrangeira em qualquer lugar do arquivo é recusada, até em conta não escolhida', () => {
    const outra = extrato(UMA, '88888-0').replace('BRL', 'USD');
    expect(recusa(ler(arquivo(extrato(UMA) + outra)))).toEqual(['moeda_nao_suportada']);
    expect(recusa(ler(arquivo(`<INVSTMTRS><CURDEF>USD</INVSTMTRS>${extrato(UMA)}`)))).toEqual([
      'moeda_nao_suportada',
    ]);
  });

  it('correção repetida com só uma preenchida é recusada', () => {
    const resto = '<CORRECTFITID>\n<CORRECTFITID>A1';
    expect(recusa(ler(comTransacoes({ valor: '-1', resto })))).toEqual(['correcao_de_lancamento']);
  });

  it('FITID ou NAME repetido: igual vale uma vez; diferente é erro', () => {
    const igual = { valor: '-1', resto: '<FITID>A\n<FITID>A\n<NAME>X\n<NAME>X' };
    expect(lido(ler(comTransacoes(igual))).lancamentos).toMatchObject([{ fitid: 'A', descricao: 'X' }]);
    const resto = '<FITID>A\n<FITID>B\n<NAME>X\n<NAME>Y';
    expect(recusa(ler(comTransacoes({ valor: '-1', resto })))).toEqual([
      'linhas_com_erro',
      '18:descricao:campo_repetido',
      '16:fitid:campo_repetido',
    ]);
  });

  it('todos os sinais ao contrário do tipo: recusa; um coerente basta para não recusar', () => {
    const trocados = [
      { valor: '50.00', tipo: 'DEBIT' },
      { valor: '-80.00', tipo: 'CREDIT' },
    ];
    expect(recusa(ler(comTransacoes(...trocados)))).toEqual(['sinal_nao_confiavel']);
    expect(recusa(ler(comTransacoes(...trocados, { valor: '-1' })))).toEqual(['sinal_nao_confiavel']);
    const coerente = lido(ler(comTransacoes(...trocados, { valor: '-1', tipo: 'FEE' })));
    expect(valores(coerente)).toEqual([5_000n, -8_000n, -100n]);
  });

  it.each(['<CORRECTFITID>A1', '<CORRECTACTION>DELETE'])(
    'correção de outro lançamento (%s) é recusada',
    (resto) => {
      expect(recusa(ler(comTransacoes({ valor: '-1', resto })))).toEqual(['correcao_de_lancamento']);
    },
  );

  it('pendente não é importado: vira aviso com a contagem', () => {
    const pendente = '<STMTTRNP><TRNTYPE>DEBIT<DTTRAN>20261226<TRNAMT>-9.00<NAME>PENDENTE</STMTTRNP>';
    const resultado = lido(ler(arquivo(extrato(UMA + pendente + pendente))));
    expect(valores(resultado)).toEqual([-100n]);
    expect(resultado.avisos).toEqual(['lancamentos_pendentes']);
    expect(resultado.pendentes).toBe(2);
    expect(lido(ler(comTransacoes({ valor: '-1' }))).pendentes).toBe(0);
  });

  it.each(['DEBIT', 'CHECK', 'PAYMENT', 'FEE', 'SRVCHG', 'DIRECTDEBIT', 'CASH', 'cash'])(
    '%s positivo sem nenhum valor negativo no arquivo é recusado',
    (tipo) => {
      const texto = comTransacoes({ valor: '50.00', tipo }, { valor: '80.00', tipo: 'CREDIT' });
      expect(recusa(ler(texto))).toEqual(['sinal_nao_confiavel']);
    },
  );
});

describe('OFX grande ou hostil: o tempo cresce com o tamanho, não com o quadrado dele', () => {
  const encher = (pedaco: string): string => pedaco.repeat(Math.floor(CINCO_MB / pedaco.length));
  const linhas = (quantidade: number): Campos[] =>
    Array.from({ length: quantidade }, () => ({ valor: '-0.01' }));

  it(
    '10.000 lançamentos cabem, até numa linha só; 10.001 não',
    () => {
      const texto = comTransacoes(...linhas(10_000));
      expect(valores(lido(ler(texto)))).toHaveLength(10_000);
      const numaLinha = lido(ler(texto.replaceAll('\n', ' ')));
      expect(numaLinha.lancamentos.at(-1)).toMatchObject({ linha: 1, posicao: 10_000 });
      expect(recusa(ler(comTransacoes(...linhas(10_001))))).toEqual(['linhas_demais']);
    },
    PRAZO_DO_HOSTIL_MS,
  );

  it.each([
    ['só <', '<', 'arquivo_malformado'],
    ['marcas que não terminam', '<A', 'arquivo_malformado'],
    ['marcas sem fechar', '<A>', 'formato_nao_reconhecido'],
    ['só quebras de linha', '\n', 'formato_nao_reconhecido'],
    ['uma marca por linha', '<A>\n', 'formato_nao_reconhecido'],
    ['só &', '&', 'formato_nao_reconhecido'],
    ['blocos que abrem e fecham', '<STATUS></STATUS>', 'linhas_demais'],
    ['blocos que não fecham', '<STATUS>', 'arquivo_malformado'],
  ])(
    '5 MB: %s',
    (_nome, pedaco, codigo) => {
      expect(recusa(ler(encher(pedaco)))).toEqual([codigo]);
    },
    PRAZO_DO_HOSTIL_MS,
  );

  it.each([
    ['marca ilegível', '<A><', ['arquivo_malformado']],
    ['marcas que o leitor não usa', '\n<A>x', ['lido']],
    ['MEMO curto repetido', '<MEMO>a', ['linhas_com_erro', '16:descricao:campo_longo_demais']],
    ['campos repetidos', '<MEMO>&', ['linhas_com_erro', '16:descricao:campo_longo_demais']],
    ['uma descrição gigante', '&amp;', ['linhas_com_erro', '16:descricao:campo_longo_demais']],
    ['uma descrição em muitas linhas', 'x\n', ['linhas_com_erro', '16:descricao:campo_longo_demais']],
  ])(
    '5 MB dentro de um lançamento: %s',
    (_nome, pedaco, esperado) => {
      const resultado = ler(comTransacoes({ valor: '-1', resto: `<MEMO>a${encher(pedaco)}` }));
      expect(resultado.tipo === 'lido' ? ['lido'] : recusa(resultado)).toEqual(esperado);
    },
    PRAZO_DO_HOSTIL_MS,
  );
});
