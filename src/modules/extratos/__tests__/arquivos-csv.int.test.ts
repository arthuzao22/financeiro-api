// S7.5 (QA) · o arquivo CSV como os bancos o escrevem, da rota ao extrato: codificação, cabeçalho fora da primeira
// linha, aspas, saldo e rodapé, as formas do valor com a soma em centavos, e o ciclo confirmar, desfazer, reimportar.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { statusDe } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { ativasDa } from './apoio-das-acoes.js';
import {
  type Bancada,
  type Cena,
  confirmarOk,
  descartarOk,
  desfazerOk,
  encerrarBancadas,
  importar,
  novaBancada,
  novaCena,
  ofx,
  previa,
} from './apoio-das-importacoes.js';
import { criarModeloOk, csv, GENERICO, importarCsv } from './apoio-do-csv.js';

let bancada: Bancada;
beforeAll(() => {
  bancada = novaBancada();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

async function comModelo(config: MapeamentoCsv = GENERICO): Promise<{ cena: Cena; modeloId: string }> {
  const cena = await novaCena(bancada);
  return { cena, modeloId: (await criarModeloOk(cena, { config })).id };
}

/** Situação ou motivo, e valor, de cada linha da prévia. */
const linhasDa = async (cena: Cena, id: string): Promise<unknown[]> =>
  (await previa(cena, id)).dados.linhas.map(({ situacao, motivo, valor }) => [motivo ?? situacao, valor]);

describe('codificação', () => {
  const TEXTO = csv([{ valor: -1_290n, texto: 'MANUTENÇÃO – AÇÕES' }]);
  /** No windows-1252 o travessão é o byte 0x96; as letras acentuadas são as do latin1. */
  const EM_1252 = Buffer.from(TEXTO.replace('–', '\u0096'), 'latin1');
  const COM_BOM = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(TEXTO)]);

  it.each([
    ['windows-1252', EM_1252],
    ['UTF-8 com BOM', COM_BOM],
    ['UTF-8 com BOM e CRLF', Buffer.from(`\ufeff${TEXTO.replaceAll('\n', '\r\n')}`)],
    ['UTF-16 com BOM', Buffer.from(`\ufeff${TEXTO}`, 'utf16le')],
  ])('%s: acha as colunas com acento e guarda o texto certo', async (_nome, bytes) => {
    const { cena, modeloId } = await comModelo();
    const { dados } = await previa(cena, await importarCsv(cena, bytes, modeloId), { situacao: 'nova' });
    expect(dados.linhas).toMatchObject([
      { posicao: 2, descricao: 'MANUTENÇÃO – AÇÕES', valor: '-12.90', data: '2026-12-10' },
    ]);
  });

  it('RN-07c: o mesmo extrato em outra codificação já está importado', async () => {
    const { cena, modeloId } = await comModelo();
    await confirmarOk(cena, await importarCsv(cena, EM_1252, modeloId));
    const id = await importarCsv(cena, COM_BOM, modeloId);
    expect((await previa(cena, id)).dados.contadores).toMatchObject({ novas: 0, jaImportadas: 1 });
  });
});

describe('estrutura do arquivo', () => {
  it('cabeçalho na linha 5, depois de aspas com quebra de linha e de linha em branco', async () => {
    const { cena, modeloId } = await comModelo({ ...GENERICO, linhaDoCabecalho: 5 });
    const linhas = [
      'Banco Fictício;Extrato',
      '"Período',
      '01/12/2026 a 31/12/2026"',
      '',
      'Data;Histórico;Valor',
      '10/12/2026;CAFE;-5,00',
    ];
    const id = await importarCsv(cena, linhas.join('\n'), modeloId);
    expect(await linhasDa(cena, id)).toEqual([
      ['sem_lancamento', null],
      ['sem_lancamento', null],
      ['sem_lancamento', null],
      ['nova', '-5.00'],
    ]);
  });

  it('cabeçalho em outra linha que não a do modelo: recusado', async () => {
    const { cena, modeloId } = await comModelo({ ...GENERICO, linhaDoCabecalho: 5 });
    const id = await importarCsv(cena, csv([{ valor: -500n }]), modeloId);
    expect((await previa(cena, id)).dados.falha).toEqual({ codigo: 'cabecalho_nao_encontrado', erros: [] });
  });

  it('aspas com separador, quebra de linha e aspa dobrada; o erro depois delas aponta a linha certa', async () => {
    const { cena, modeloId } = await comModelo();
    const campo = '"PIX; ""LOJA""\nCENTRO"';
    const boas = `Data;Histórico;Valor\n10/12/2026;${campo};"-1.234,56"\n10/12/2026;CAFE;-5,00`;
    const id = await importarCsv(cena, boas, modeloId);
    const { dados } = await previa(cena, id, { situacao: 'nova' });
    expect(dados.linhas).toMatchObject([
      { posicao: 2, descricao: 'PIX; "LOJA"\nCENTRO', valor: '-1234.56' },
      { posicao: 3, descricao: 'CAFE', valor: '-5.00' },
    ]);
    await confirmarOk(cena, id);
    expect(await ativasDa(cena)).toEqual({ soma: -123_956, linhas: 2 });

    const ruim = await importarCsv(cena, `${boas}\n10/12/2026;X;abc`, modeloId);
    expect((await previa(cena, ruim)).dados.falha).toEqual({
      codigo: 'linhas_com_erro',
      erros: [{ linha: 5, posicao: 4, codigo: 'valor_invalido', campo: 'valor' }],
    });
  });
});

interface Forma {
  readonly valor: MapeamentoCsv['valor'];
  readonly titulos: string;
  /** Saldo anterior, três saídas, uma entrada, total e saldo final. */
  readonly celulas: readonly [string, string, string, string, string, string, string];
}

const FORMAS: readonly [string, Forma][] = [
  [
    'com sinal: parênteses, menos depois e menos antes',
    {
      valor: { modo: 'com_sinal', coluna: 'V' },
      titulos: 'V',
      celulas: ['1.000,00', '(200,00)', '200,00-', '-R$ 1.234,56', 'R$ 50,05', '1.634,56', '9,00'],
    },
  ],
  [
    'com D ou C: com e sem o menos',
    {
      valor: { modo: 'com_dc', coluna: 'V', colunaDaLetra: 'T' },
      titulos: 'V;T',
      celulas: ['1.000,00;C', '200,00;D', '-200,00;D', '1.234,56;d', '50,05;C', '1.634,56;D', '9,00;C'],
    },
  ],
  [
    'débito e crédito: com e sem o menos',
    {
      valor: { modo: 'debito_credito', colunaDeDebito: 'Deb', colunaDeCredito: 'Cred' },
      titulos: 'Deb;Cred',
      celulas: [';1.000,00', '200,00;', '-200,00;', '1.234,56;0,00', ';50,05', '1.634,56;50,05', ';9,00'],
    },
  ],
];

describe('saldo, rodapé e as formas do valor', () => {
  it.each(FORMAS)('%s: entram quatro, somando -158451', async (_forma, { valor, titulos, celulas }) => {
    const { cena, modeloId } = await comModelo({ ...GENERICO, valor });
    const [anterior, a, b, c, d, total, final] = celulas;
    const linhas = [
      `Data;Histórico;${titulos}`,
      `10/12/2026;SALDO ANTERIOR;${anterior}`,
      `10/12/2026;A;${a}`,
      `10/12/2026;B;${b}`,
      `10/12/2026;C;${c}`,
      `10/12/2026;D;${d}`,
      `;TOTAL;${total}`,
      `;SALDO FINAL;${final}`,
    ];
    const id = await importarCsv(cena, linhas.join('\n'), modeloId);
    const { dados } = await previa(cena, id);
    expect(dados.linhas.map(({ motivo, situacao }) => motivo ?? situacao)).toEqual([
      'sem_lancamento',
      'linha_de_saldo',
      ...Array.from({ length: 4 }, () => 'nova'),
      'sem_lancamento',
      'linha_de_saldo',
    ]);
    const novas = dados.linhas.filter(({ situacao }) => situacao === 'nova');
    expect(novas.map((linha) => linha.valor)).toEqual(['-200.00', '-200.00', '-1234.56', '50.05']);
    await confirmarOk(cena, id);
    expect(await ativasDa(cena)).toEqual({ soma: -158_451, linhas: 4 });
  });
});

describe('ciclo e contas', () => {
  it('descartar não grava; desfazer anula; a reimportação entra de novo, uma vez só (D97)', async () => {
    const { cena, modeloId } = await comModelo();
    const texto = csv([{ valor: -1_290n }, { valor: 5_000n, texto: 'PIX' }]);
    const cheia = { soma: 3_710, linhas: 2 };
    const vazia = { soma: 0, linhas: 0 };

    const descartada = await importarCsv(cena, texto, modeloId);
    expect(await descartarOk(cena, descartada)).toMatchObject({ status: 'descartada', formato: 'csv' });
    expect(await ativasDa(cena)).toEqual(vazia);

    const primeira = await importarCsv(cena, texto, modeloId);
    await confirmarOk(cena, primeira);
    expect(await ativasDa(cena)).toEqual(cheia);
    expect(await desfazerOk(cena, primeira)).toMatchObject({ status: 'desfeita', linhasAnuladas: 2 });
    expect(await ativasDa(cena)).toEqual(vazia);

    const segunda = await importarCsv(cena, texto, modeloId);
    expect((await previa(cena, segunda)).dados.contadores).toMatchObject({ novas: 2, jaImportadas: 0 });
    await confirmarOk(cena, segunda);
    const terceira = await importarCsv(cena, texto, modeloId);
    expect((await previa(cena, terceira)).dados.contadores).toMatchObject({ novas: 0, jaImportadas: 2 });
    await confirmarOk(cena, terceira);
    expect(await ativasDa(cena)).toEqual(cheia);
    expect(await statusDe(primeira)).toBe('desfeita');
  });

  it('o modelo geral serve às duas contas, e cada uma recebe as suas linhas', async () => {
    const { cena, modeloId } = await comModelo();
    const outra = { ...cena, contaId: cena.outraContaId };
    await confirmarOk(cena, await importarCsv(cena, csv([{ valor: -1_290n }]), modeloId));
    const naOutra = await importarCsv(outra, csv([{ valor: -1_290n }, { valor: 700n }]), modeloId);
    // A impressão digital leva a conta: a linha igual da primeira conta não conta aqui.
    expect((await previa(outra, naOutra)).dados.contadores).toMatchObject({ novas: 2, jaImportadas: 0 });
    await confirmarOk(outra, naOutra);
    expect(await ativasDa(cena)).toEqual({ soma: -1_290, linhas: 1 });
    expect(await ativasDa(outra)).toEqual({ soma: -590, linhas: 2 });
  });

  it('OFX sem mapeamentoId continua OFX, com mapeamento nulo, mesmo com modelo cadastrado', async () => {
    const { cena } = await comModelo();
    const { dados } = await previa(cena, await importar(cena, ofx([{ valor: -1_290n, fitid: 'A1' }])));
    expect(dados).toMatchObject({
      formato: 'ofx',
      mapeamento: null,
      status: 'pronta',
      contaDoArquivo: { situacao: 'confere' },
      linhas: [{ situacao: 'nova', valor: '-12.90' }],
    });
  });

  it.each([
    ['CSV como OFX', csv([{ valor: -98_765n, texto: 'SEGREDO' }]), false],
    ['OFX como CSV', ofx([{ valor: -98_765n, memo: 'SEGREDO' }]), true],
  ])('%s em .txt: falhou, sem linha nenhuma e sem conteúdo', async (_caso, texto, comoCsv) => {
    const { cena, modeloId } = await comModelo();
    const id = comoCsv ? await importarCsv(cena, texto, modeloId) : await importar(cena, texto);
    const { dados } = await previa(cena, id);
    const codigo = comoCsv ? 'coluna_ausente' : 'formato_nao_reconhecido';
    expect(dados).toMatchObject({ status: 'falhou', falha: { codigo }, linhas: [] });
    expect(JSON.stringify(dados)).not.toMatch(/SEGREDO|987[.,]65/);
  });
});
