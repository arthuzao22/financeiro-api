// Extratos CSV fictícios, inventados para o teste: nenhum banco, conta, pessoa ou valor é real.
import { describe, expect, it } from 'vitest';
import {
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
const simples = (...linhas: string[]): ResultadoDaLeitura =>
  ler(COM_SINAL, 'Data;Histórico;Valor', ...linhas);
const comDc = (...linhas: string[]): ResultadoDaLeitura =>
  ler(COM_DC, 'Data;Histórico;Valor;Tipo', ...linhas);
const duas = (...linhas: string[]): ResultadoDaLeitura =>
  ler(DUAS_COLUNAS, 'Data;Histórico;Débito;Crédito', ...linhas);

describe('as três formas do valor', () => {
  it('cenário 16: com sinal', () => {
    const linhas = ['(200,00)', '200,00-', '-R$ 200,00', '200,00'].map((valor) => `10/12/2026;X;${valor}`);
    expect(valores(lido(simples(...linhas)))).toEqual([-20_000n, -20_000n, -20_000n, 20_000n]);
  });

  it('com sinal e nenhuma saída: avisa, sem recusar', () => {
    const semATipo = ler(COM_SINAL, 'Data;Histórico;Valor;Tipo', '10/12/2026;TARIFA;12,90;D');
    expect(valores(lido(semATipo))).toEqual([1_290n]);
    expect(lido(semATipo).avisos).toEqual(['sem_valor_negativo']);
    const comSaida = simples('10/12/2026;X;12,90', '10/12/2026;X;-0,01');
    expect(lido(comSaida).avisos).toEqual([]);
  });

  it('só entradas não gera aviso quando a saída tem lugar próprio, nem quando nada entrou', () => {
    expect(lido(comDc('10/12/2026;X;12,90;C')).avisos).toEqual([]);
    expect(lido(duas('10/12/2026;X;;12,90')).avisos).toEqual([]);
    expect(lido(simples('10/12/2026;SALDO DO DIA;12,90')).avisos).toEqual([]);
  });

  it('cenário 17: com D ou C', () => {
    const certas = comDc('10/12/2026;X;200,00;D', '10/12/2026;X;200,00;c', '10/12/2026;X;-200,00;D');
    expect(valores(lido(certas))).toEqual([-20_000n, 20_000n, -20_000n]);
    expect(recusa(comDc('10/12/2026;X;200,00;', '10/12/2026;X;-200,00;C', '10/12/2026;X;1,00;Z'))).toEqual([
      'linhas_com_erro',
      '2:valor:valor_sem_sinal',
      '3:valor:sinal_contraditorio',
      '4:valor:valor_sem_sinal',
    ]);
  });

  it('cenário 18: débito e crédito em colunas separadas', () => {
    const certas = duas('10/12/2026;X;200,00;', '10/12/2026;X;-200,00;0,00', '10/12/2026;X;;50,00');
    expect(valores(lido(certas))).toEqual([-20_000n, -20_000n, 5_000n]);
    expect(recusa(duas('10/12/2026;X;200,00;50,00', '10/12/2026;X;;-50,00', '10/12/2026;X;;'))).toEqual([
      'linhas_com_erro',
      '2:valor:debito_e_credito',
      '3:valor:sinal_contraditorio',
      '4:valor:campo_ausente',
    ]);
  });

  it('cenário 19: milhar com ponto, em grupos de 3', () => {
    expect(valores(lido(simples('10/12/2026;X;1.234')))).toEqual([123_400n]);
    expect(recusa(simples('10/12/2026;X;1.23,45', '10/12/2026;X;1,234.56'))).toEqual([
      'linhas_com_erro',
      '2:valor:valor_invalido',
      '3:valor:valor_invalido',
    ]);
  });
});

describe('o que não é lançamento', () => {
  it('cenário 20: total sem data é ignorado; outro valor sem data é erro', () => {
    const resultado = lido(simples('10/12/2026;X;1,00', ';TOTAL;1.000,00', 'Total do período;;1.000,00'));
    expect(motivos(resultado)).toEqual(['sem_lancamento', 'sem_lancamento', 'sem_lancamento']);
    expect(recusa(simples(';PIX JOAO;1.000,00', ';TOTALPASS;10,00'))).toEqual([
      'linhas_com_erro',
      '2:data:campo_ausente',
      '3:data:campo_ausente',
    ]);
  });

  it('cenários 9, 10 e 29: zero, saldo, véspera do corte e futuro', () => {
    const resultado = lido(
      simples(
        '10/12/2026;X;0,00',
        '10/12/2026;SALDO DO DIA;',
        'Saldo anterior;;1.000,00',
        '30/11/2026;X;-1,00',
        '01/12/2026;SALDO DEVEDOR ACORDO;-300,00',
        '27/12/2026;X;-1,00',
        ';continuação do histórico;',
      ),
    );
    expect(valores(resultado)).toEqual([-30_000n]);
    expect(motivos(resultado)).toEqual([
      'sem_lancamento',
      'valor_zero',
      'linha_de_saldo',
      'linha_de_saldo',
      'antes_do_corte',
      'data_futura',
      'sem_lancamento',
    ]);
    expect(resultado.ignoradas.at(-1)).toMatchObject({ linha: 8, descricao: 'continuação do histórico' });
  });

  it('data sem valor, ou em outro formato, é erro', () => {
    expect(recusa(simples('10/12/2026;X;', '2026-12-10;X;', '10/12/2026;X'))).toEqual([
      'linhas_com_erro',
      '2:valor:campo_ausente',
      '3:data:data_invalida',
      '3:valor:campo_ausente',
      '4::colunas_a_menos',
    ]);
  });

  it('só cabeçalho e rodapé: sem lançamentos', () => {
    expect(recusa(simples('', ';TOTAL;0,00'))).toEqual(['sem_lancamentos']);
  });
});

describe('colunas e cabeçalho', () => {
  it('usa a linha do cabeçalho, junta as descrições e lê o documento', () => {
    const mapeamento: MapeamentoCsv = {
      ...COM_SINAL,
      separador: ',',
      decimal: 'ponto',
      linhaDoCabecalho: 3,
      colunasDaDescricao: ['Tipo', 'Detalhe'],
      colunaDoDocumento: 'Doc',
    };
    const texto = ['Extrato fictício', '', 'Doc,Valor, Data ,Tipo,Detalhe', '0,-1.50,10/12/2026,Pix,Loja'];
    const { lancamentos, conta } = lido(ler(mapeamento, ...texto, '42,"1,000.00",11/12/2026,Pix,'));
    expect(lancamentos).toMatchObject([
      { linha: 4, posicao: 3, data: dia('2026-12-10'), descricao: 'Pix Loja', documento: null, fitid: null },
      { linha: 5, posicao: 4, data: dia('2026-12-11'), descricao: 'Pix', documento: '42' },
    ]);
    expect(conta.situacao).toBe('nao_informada');
  });

  it('coluna que falta, coluna repetida e cabeçalho fora do lugar recusam o arquivo', () => {
    expect(recusa(ler(COM_SINAL, 'Data;Valor'))).toEqual(['coluna_ausente']);
    expect(recusa(ler(COM_SINAL, 'Data;Histórico;Valor;Valor'))).toEqual(['coluna_repetida']);
    expect(recusa(ler({ ...COM_SINAL, linhaDoCabecalho: 9 }, 'Data;Histórico;Valor'))).toEqual([
      'cabecalho_nao_encontrado',
    ]);
  });

  it('valor com vírgula sem aspas em CSV de vírgula não perde os centavos calado', () => {
    const mapeamento: MapeamentoCsv = { ...COM_SINAL, separador: ',' };
    const cabecalho = 'Data,Histórico,Valor';
    expect(recusa(ler(mapeamento, cabecalho, '10/12/2026,X,-20,50', '10/12/2026,X,0,50'))).toEqual([
      'linhas_com_erro',
      '2::colunas_a_mais',
      '3::colunas_a_mais',
    ]);
    expect(valores(lido(ler(mapeamento, cabecalho, '10/12/2026,X,"-20,50"')))).toEqual([-2_050n]);
    const comObservacao = `${cabecalho},Observação`;
    for (const linha of ['10/12/2026,X,-20,50,', '10/12/2026,X,"-20,50",,']) {
      expect(recusa(ler(mapeamento, comObservacao, linha, linha))).toEqual([
        'linhas_com_erro',
        '2::colunas_a_mais',
        '3::colunas_a_mais',
      ]);
    }
  });

  describe('CSV de vírgula: valor sem centavos é recusado', () => {
    const deVirgula = (mapeamento: MapeamentoCsv, ...linhas: string[]): ResultadoDaLeitura =>
      ler({ ...mapeamento, separador: ',' }, ...linhas);
    const semCentavos = (linha: number): string => `${String(linha)}:valor:valor_sem_centavos`;

    it('com sinal', () => {
      const cabecalho = 'Data,Histórico,Valor,Observação';
      const linhas = ['10/12/2026,X,-20,50', '10/12/2026,X,"-20",', '10/12/2026,X,"-20,50",'];
      expect(recusa(deVirgula(COM_SINAL, cabecalho, ...linhas))).toEqual([
        'linhas_com_erro',
        semCentavos(2),
        semCentavos(3),
      ]);
      expect(valores(lido(deVirgula(COM_SINAL, cabecalho, '10/12/2026,X,"-20,50",')))).toEqual([-2_050n]);
    });

    it('com D ou C', () => {
      const cabecalho = 'Data,Histórico,Valor,Tipo';
      expect(recusa(deVirgula(COM_DC, cabecalho, '10/12/2026,X,20,D'))).toEqual([
        'linhas_com_erro',
        semCentavos(2),
      ]);
      expect(valores(lido(deVirgula(COM_DC, cabecalho, '10/12/2026,X,"20,50",D')))).toEqual([-2_050n]);
    });

    it('com débito e crédito: a célula vazia continua sendo ausência de valor', () => {
      const cabecalho = 'Data,Histórico,Débito,Crédito';
      const certas = ['10/12/2026,X,"20,50",', '10/12/2026,X,,"1.000,00"'];
      expect(valores(lido(deVirgula(DUAS_COLUNAS, cabecalho, ...certas)))).toEqual([-2_050n, 100_000n]);
      const erradas = ['10/12/2026,X,20,', '10/12/2026,X,,20', '10/12/2026,X,20,50'];
      expect(recusa(deVirgula(DUAS_COLUNAS, cabecalho, ...erradas))).toEqual([
        'linhas_com_erro',
        semCentavos(2),
        semCentavos(3),
        semCentavos(4),
      ]);
    });

    it('nos outros CSV, o valor sem centavos continua valendo', () => {
      expect(valores(lido(simples('10/12/2026;X;-20')))).toEqual([-2_000n]);
    });

    it('com decimal ponto também: a vírgula do milhar sem aspas separaria o valor', () => {
      const comPonto: MapeamentoCsv = { ...COM_SINAL, decimal: 'ponto' };
      const lerPonto = (valor: string): ResultadoDaLeitura =>
        deVirgula(comPonto, 'Data,Histórico,Valor,Observação', `10/12/2026,X,${valor}`);
      expect(recusa(lerPonto('-1,234.56'))).toEqual(['linhas_com_erro', semCentavos(2)]);
      expect(recusa(lerPonto('"-1,234",'))).toEqual(['linhas_com_erro', semCentavos(2)]);
      expect(valores(lido(lerPonto('"-1,234.56",')))).toEqual([-123_456n]);
    });
  });

  describe('células deslocadas por separador sem aspas', () => {
    const comSaldo = (...linhas: string[]): ResultadoDaLeitura =>
      ler(COM_SINAL, 'Data;Histórico;Valor;Saldo', ...linhas);

    it('linha com data tem de ter as células do cabeçalho, mesmo que todas sobrem igual', () => {
      expect(valores(lido(comSaldo('10/12/2026;A;-1,00;9,00', '10/12/2026;B;-2,00;')))).toEqual([
        -100n,
        -200n,
      ]);
      const linhas = ['10/12/2026;PIX;50;-10,00;', '10/12/2026;B;-2,00;7,00;'];
      expect(recusa(comSaldo(...linhas))).toEqual([
        'linhas_com_erro',
        '2::colunas_a_mais',
        '3::colunas_a_mais',
      ]);
    });

    it.each(['10/12/2026', '10-12-26', '2026.12.10', '10/dez/2026', '10/12/2026 14:30'])(
      'data em outra coluna (%s) também conta, e antes de ignorar',
      (data) => {
        expect(recusa(comSaldo('10/12/2026;A;-1,00;9,00', `SALDO;X;${data};;-300,00`))).toEqual([
          'linhas_com_erro',
          '3::colunas_a_mais',
        ]);
      },
    );

    it('sem data em célula nenhuma, a linha de outra largura segue a regra das ignoradas', () => {
      const resultado = lido(comSaldo('10/12/2026;A;-1,00;9,00', 'Fim do extrato', ';TOTAL;-1,00'));
      expect(motivos(resultado)).toEqual(['sem_lancamento', 'sem_lancamento', 'sem_lancamento']);
    });

    it('conteúdo em coluna sem nome é erro: o valor pode ter vindo da coluna vizinha', () => {
      const texto = ['Data;Histórico;Valor;', '10/12/2026;PIX;50;-10,00'];
      expect(recusa(ler(COM_SINAL, ...texto))).toEqual(['linhas_com_erro', '2::colunas_a_mais']);
    });

    it('célula a menos traria o valor da coluna vizinha: recusada, mesmo em todas as linhas', () => {
      expect(recusa(comSaldo('10/12/2026;-1,00;9,00', '10/12/2026;-2,00;7,00'))).toEqual([
        'linhas_com_erro',
        '2::colunas_a_menos',
        '3::colunas_a_menos',
      ]);
    });

    it('o separador final só vale se o cabeçalho também o tiver', () => {
      const cabecalho = 'Data;Histórico;Valor;';
      expect(valores(lido(ler(COM_SINAL, cabecalho, '10/12/2026;A;-1,00;')))).toEqual([-100n]);
      expect(recusa(ler(COM_SINAL, cabecalho, '10/12/2026;A;-1,00'))).toEqual([
        'linhas_com_erro',
        '2::colunas_a_menos',
      ]);
    });
  });

  it('data que não se lê, com valor, é erro, e não rodapé', () => {
    const linhas = ['10/dez/2026;TOTAL ENERGIES;-5,00', '10/dez/2026;SALDO;-5,00', 'dez;TOTAL;-5,00'];
    expect(recusa(simples(...linhas, '10/dez/2026;X;'))).toEqual([
      'linhas_com_erro',
      '2:data:data_invalida',
      '3:data:data_invalida',
      '4:data:data_invalida',
      '5:data:data_invalida',
      '5:valor:campo_ausente',
    ]);
    const rodape = lido(simples('10/12/2026;X;-1,00', 'SALDO;;5,00', 'TOTAL;;5,00'));
    expect(motivos(rodape)).toEqual(['sem_lancamento', 'linha_de_saldo', 'sem_lancamento']);
  });
});

describe('aspas (RFC 4180)', () => {
  it('separador, quebra de linha e aspa dobrada dentro do campo; a contagem de linhas continua certa', () => {
    const { lancamentos } = lido(simples('10/12/2026;"A;B\n""C""";-1,00', '10/12/2026;BAR "X" LTDA;-2,00'));
    expect(lancamentos).toMatchObject([
      { linha: 2, descricao: 'A;B\n"C"' },
      { linha: 4, descricao: 'BAR "X" LTDA' },
    ]);
  });

  it.each(['10/12/2026;"aberta;-1,00', '10/12/2026;"A"B;-1,00'])('recusa %s', (linha) => {
    expect(recusa(simples(linha))).toEqual(['linhas_com_erro', '2::aspas_invalidas']);
  });

  it('limita a 2.000 caracteres por campo e 100 colunas', () => {
    const campo = 'x'.repeat(2_000);
    const cabecalho = `Data;Histórico;Valor${';'.repeat(97)}`;
    const linha = `10/12/2026;${campo};1,00${';'.repeat(97)}`;
    expect(valores(lido(ler(COM_SINAL, cabecalho, linha)))).toEqual([100n]);
    expect(recusa(simples(`10/12/2026;${campo}x;1,00`))).toEqual([
      'linhas_com_erro',
      '2::campo_longo_demais',
    ]);
    expect(recusa(simples(`10/12/2026;"${campo}x";1,00`))).toEqual([
      'linhas_com_erro',
      '2::campo_longo_demais',
    ]);
    expect(recusa(simples(`10/12/2026;X;1,00${';'.repeat(98)}`))).toEqual([
      'linhas_com_erro',
      '2::colunas_demais',
    ]);
  });
});

describe('CSV grande ou hostil: o tempo cresce com o tamanho, não com o quadrado dele', () => {
  const encher = (pedaco: string): string => pedaco.repeat(Math.floor(CINCO_MB / pedaco.length));
  const linhas = (quantidade: number): string[] =>
    Array.from({ length: quantidade }, () => '10/12/2026;CAFE;-0,01');

  it(
    '10.000 lançamentos cabem, com total no fim; 10.001 não',
    () => {
      expect(valores(lido(simples(...linhas(10_000), ';TOTAL;-100,00')))).toHaveLength(10_000);
      expect(recusa(simples(...linhas(10_001)))).toEqual(['linhas_demais']);
    },
    PRAZO_DO_HOSTIL_MS,
  );

  it.each([
    ['aspas que não fecham', `"${encher('a')}`, ['linhas_com_erro', '2::aspas_invalidas']],
    ['só aspas', `"${encher('""')}`, ['linhas_com_erro', '2::aspas_invalidas']],
    ['uma linha gigante', encher('a'), ['linhas_com_erro', '2::campo_longo_demais']],
    ['só separadores', encher(';'), ['linhas_com_erro', '2::colunas_demais']],
    ['só linhas em branco', encher('\n'), ['sem_lancamentos']],
    ['linhas só com separador', encher(';;\n'), ['sem_lancamentos']],
    ['linhas sem lançamento', encher(';x\n'), ['linhas_demais']],
  ])(
    '5 MB: %s',
    (_nome, conteudo, esperado) => {
      expect(recusa(simples(conteudo))).toEqual(esperado);
    },
    PRAZO_DO_HOSTIL_MS,
  );
});
