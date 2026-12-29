// S7.3b (QA) · a prévia contra o extrato já gravado no Postgres real (S7.1-regras, cenários 11, 12 e 23 a 29):
// ocorrências, código reaproveitado, linha anulada, corte, saldo do banco e isolamento. Dinheiro em centavos.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  desfazendo,
  extratoDe,
  mudarConta,
  naSessao,
} from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  aceitarNoBanco,
  type Bancada,
  type Cena,
  confirmarNoBanco,
  encerrarBancadas,
  type Extra,
  importar,
  novaBancada,
  novaCena,
  ofx,
  previa,
  type Transacao,
} from './apoio-das-importacoes.js';

let bancada: Bancada;
beforeAll(() => {
  bancada = novaBancada();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const TARIFA: Transacao = { valor: -1_290n, memo: 'TARIFA PIX' };
const vezes = (quantas: number, transacao: Transacao): Transacao[] =>
  Array.from({ length: quantas }, () => transacao);
const comCodigos = (transacao: Transacao, ...fitids: string[]): Transacao[] =>
  fitids.map((fitid) => ({ ...transacao, fitid }));
const saldo = (valor: string, data: string): { readonly resto: string } => ({
  resto: `<LEDGERBAL>\n<BALAMT>${valor}\n<DTASOF>${data}\n</LEDGERBAL>\n`,
});

interface Identidade {
  readonly situacao: string;
  readonly motivo: string | null;
  readonly fitid: string | null;
  readonly ocorrencia: number | null;
}

/** O que a prévia guarda e a API não mostra: a identidade que a linha terá no extrato. */
async function identidades(importacaoId: string): Promise<Identidade[]> {
  const { rows } = await dono.query<Identidade>(
    `select situacao, motivo, fitid, ocorrencia from importacao_linhas
      where importacao_id = $1 order by posicao`,
    [importacaoId],
  );
  return rows;
}

/** Importa e confirma tudo, com as possíveis duplicadas. */
async function gravar(cena: Cena, transacoes: readonly Transacao[], extra: Extra = {}): Promise<string> {
  const id = await importar(cena, ofx(transacoes, extra));
  await aceitarNoBanco(cena, id);
  return id;
}

const gravarNaOutraConta = async (cena: Cena, transacoes: readonly Transacao[]): Promise<string> =>
  gravar({ ...cena, contaId: cena.outraContaId }, transacoes, { conta: '777-0' });

const desfazer = async (cena: Cena, id: string): Promise<unknown> => naSessao(cena, desfazendo(cena, id));

const ja = (ocorrencia: number, fitid: string | null = null): Identidade => ({
  situacao: 'ja_importada',
  motivo: null,
  fitid,
  ocorrencia,
});

describe('RN-07c: tarifas iguais no mesmo dia', () => {
  it('23 e 24: 3 gravadas e 4 no arquivo: só a 4ª entra, com a ocorrência 4, e o banco a aceita', async () => {
    const cena = await novaCena(bancada);
    await gravar(cena, vezes(3, TARIFA));
    const id = await importar(cena, ofx(vezes(4, TARIFA)));
    expect(await identidades(id)).toEqual([
      ja(1),
      ja(2),
      ja(3),
      { situacao: 'possivel_duplicada', motivo: 'repetida_no_arquivo', fitid: null, ocorrencia: 4 },
    ]);
    await aceitarNoBanco(cena, id);
    expect(await extratoDe(id)).toEqual([{ posicao: 4, valor: '-12.90', fitid: null, anulada: false }]);
    const { dados } = await previa(cena, await importar(cena, ofx(vezes(4, TARIFA))));
    expect(dados.contadores).toEqual({ novas: 0, jaImportadas: 4, possiveisDuplicadas: 0, ignoradas: 0 });
  });

  it('com código do banco, a que falta é reconhecida em qualquer ordem', async () => {
    const cena = await novaCena(bancada);
    await gravar(cena, comCodigos(TARIFA, 'T1', 'T2', 'T3'));
    const id = await importar(cena, ofx(comCodigos(TARIFA, 'T4', 'T3', 'T2', 'T1')));
    expect(await identidades(id)).toEqual([
      { situacao: 'nova', motivo: null, fitid: 'T4', ocorrencia: 4 },
      ja(3, 'T3'),
      ja(2, 'T2'),
      ja(1, 'T1'),
    ]);
    await confirmarNoBanco(cena, id);
    expect(await extratoDe(id)).toEqual([{ posicao: 1, valor: '-12.90', fitid: 'T4', anulada: false }]);
  });
});

describe('RN-07c: código do banco que não identifica', () => {
  it('28: reaproveitado com outra data e valor: a pessoa decide; aceita, entra sem o código', async () => {
    const cena = await novaCena(bancada);
    await gravar(cena, [{ valor: -1_000n, data: '20261105', fitid: '77', memo: 'TARIFA' }]);
    const boleto = { valor: -8_000n, data: '20261205', fitid: '77', memo: 'BOLETO' };
    const id = await importar(cena, ofx([boleto]));
    expect(await identidades(id)).toEqual([
      { situacao: 'possivel_duplicada', motivo: 'codigo_reaproveitado', fitid: null, ocorrencia: 1 },
    ]);
    await aceitarNoBanco(cena, id);
    expect(await extratoDe(id)).toEqual([{ posicao: 1, valor: '-80.00', fitid: null, anulada: false }]);
  });

  it('27: repetido no arquivo com valores diferentes: 2 novas, sem código', async () => {
    const cena = await novaCena(bancada);
    const linhas = [-1_000n, -2_000n].map((valor) => ({ valor, fitid: '1' }));
    const id = await importar(cena, ofx(linhas));
    const nova = { situacao: 'nova', motivo: null, fitid: null, ocorrencia: 1 };
    expect(await identidades(id)).toEqual([nova, nova]);
    await confirmarNoBanco(cena, id);
    expect((await extratoDe(id)).map(({ valor }) => valor)).toEqual(['-10.00', '-20.00']);
  });
});

describe('linha anulada, período e corte', () => {
  it('D97: desfeita a importação, as mesmas linhas voltam como novas e entram de novo', async () => {
    const cena = await novaCena(bancada);
    const linhas = [{ ...TARIFA, fitid: 'A1' }, { valor: 50_000n }];
    await desfazer(cena, await gravar(cena, linhas));
    const id = await importar(cena, ofx(linhas));
    const nova = { situacao: 'nova', motivo: null, ocorrencia: 1 };
    expect(await identidades(id)).toEqual([
      { ...nova, fitid: 'A1' },
      { ...nova, fitid: null },
    ]);
    await confirmarNoBanco(cena, id);
    expect((await extratoDe(id)).map(({ valor }) => valor)).toEqual(['-12.90', '500.00']);
  });

  it('D97: anulada a 1ª de duas iguais, a que falta entra com a ocorrência 3, sem bater na 2ª', async () => {
    const cena = await novaCena(bancada);
    const primeira = await gravar(cena, [TARIFA]);
    await gravar(cena, vezes(2, TARIFA));
    await desfazer(cena, primeira);
    const id = await importar(cena, ofx(vezes(2, TARIFA)));
    expect(await identidades(id)).toMatchObject([ja(2), { situacao: 'possivel_duplicada', ocorrencia: 3 }]);
    await aceitarNoBanco(cena, id);
    expect(await extratoDe(id)).toHaveLength(1);
  });

  it('25 e 29: período sobreposto e corte: a véspera fica de fora, o dia do corte entra', async () => {
    const cena = await novaCena(bancada);
    await mudarConta(cena.contaId, { data_saldo_inicial: '2026-12-10' }, dono);
    const [vespera, corte, meio, depois] = ['20261209', '20261210', '20261215', '20261220'].map((data) => ({
      valor: 100n,
      data,
      memo: `VENDA ${data}`,
    }));
    const linhas = [vespera, corte, meio, depois].flatMap((linha) => linha ?? []);
    await gravar(cena, linhas.slice(1, 3));
    const { dados } = await previa(cena, await importar(cena, ofx(linhas)));
    expect(dados.linhas.map(({ data, situacao, motivo }) => [data, situacao, motivo])).toEqual([
      ['2026-12-09', 'ignorada', 'antes_do_corte'],
      ['2026-12-10', 'ja_importada', null],
      ['2026-12-15', 'ja_importada', null],
      ['2026-12-20', 'nova', null],
    ]);
  });
});

describe('saldo que o banco escreveu (LEDGERBAL)', () => {
  /**
   * No extrato: +500,00 (vale), -30,00 depois da data do saldo, +999,00 anulada e +888,00 em outra conta.
   * No arquivo: +500,00 já importada, -200,00 nova no dia do saldo e -70,00 nova depois dele.
   */
  async function comSaldo(cena: Cena, valor: string, data = '20261215'): Promise<string> {
    await desfazer(cena, await gravar(cena, [{ valor: 99_900n, memo: 'ANULADA' }]));
    await gravarNaOutraConta(cena, [{ valor: 88_800n, memo: 'OUTRA CONTA' }]);
    const importada = { valor: 50_000n, fitid: 'S1' };
    await gravar(cena, [importada, { valor: -3_000n, data: '20261216', memo: 'DEPOIS' }]);
    const novas = [
      { valor: -20_000n, fitid: 'S2', data: '20261215' },
      { valor: -7_000n, fitid: 'S3', data: '20261216' },
    ];
    return importar(cena, ofx([importada, ...novas], saldo(valor, data)));
  }

  it('11: bate: 1.000,00 + 500,00 já importados - 200,00 novos', async () => {
    const cena = await novaCena(bancada);
    const { dados } = await previa(cena, await comSaldo(cena, '1300.00'));
    expect(dados.contadores).toEqual({ novas: 2, jaImportadas: 1, possiveisDuplicadas: 0, ignoradas: 0 });
    expect(dados.saldoInformado).toEqual({
      valor: '1300.00',
      data: '2026-12-15',
      calculado: '1300.00',
      diferenca: '0.00',
    });
  });

  it('12: não bate: só avisa; o confirmar continua e nada é lançado', async () => {
    const cena = await novaCena(bancada);
    const { dados } = await previa(cena, await comSaldo(cena, '1250.00'));
    expect(dados.saldoInformado).toMatchObject({ calculado: '1300.00', diferenca: '-50.00' });
    expect(dados.acoesPermitidas).toEqual(['confirmar', 'descartar']);
    const { rows } = await dono.query('select id from movimentacoes where organizacao_id = $1', [
      cena.organizacaoId,
    ]);
    expect(rows).toEqual([]);
  });

  it('de antes do corte: aparece, mas não se confere', async () => {
    const cena = await novaCena(bancada);
    const { dados } = await previa(cena, await comSaldo(cena, '1000.00', '20251231'));
    expect(dados.saldoInformado).toEqual({
      valor: '1000.00',
      data: '2025-12-31',
      calculado: null,
      diferenca: null,
    });
  });
});

describe('isolamento', () => {
  it('o extrato de outra empresa e o de outra conta não mudam nada; nenhum id de fora aparece', async () => {
    const [cena, alheia] = [await novaCena(bancada), await novaCena(bancada)];
    const linhas = [{ ...TARIFA, fitid: 'X1' }, { valor: 70_000n }];
    await gravar(alheia, linhas);
    await gravarNaOutraConta(cena, linhas);
    const resposta = await previa(cena, await importar(cena, ofx(linhas, saldo('1687.10', '20261215'))));
    expect(resposta.dados).toMatchObject({
      contadores: { novas: 2, jaImportadas: 0, possiveisDuplicadas: 0, ignoradas: 0 },
      saldoInformado: { calculado: '1687.10', diferenca: '0.00' },
    });
    const corpo = JSON.stringify(resposta);
    for (const id of [alheia.organizacaoId, alheia.contaId, alheia.usuarioId, cena.organizacaoId]) {
      expect(corpo).not.toContain(id);
    }
  });
});
