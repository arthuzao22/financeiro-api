// S7.5 · importar CSV pela rota, com o job rodado à mão: a cópia do modelo, as três formas do valor, as recusas e
// a duplicidade entre CSV e OFX (cenários 22, 23, 24 e 26 das regras, em centavos).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroSemRequestId } from '../../auth/__tests__/cenario-de-auth.js';
import { ativasDa } from './apoio-das-acoes.js';
import {
  aceitarTudo,
  auditoriasDe,
  type Bancada,
  type Cena,
  confirmarOk,
  criar,
  criarOk,
  descartarOk,
  desfazerOk,
  encerrarBancadas,
  enviar,
  importar,
  novaBancada,
  novaCena,
  ofx,
  previa,
  processar,
} from './apoio-das-importacoes.js';
import {
  alterarModeloOk,
  criarModeloOk,
  csv,
  enviarCsv,
  GENERICO,
  importarCsv,
  type LinhaCsv,
} from './apoio-do-csv.js';

let bancada: Bancada;
beforeAll(() => {
  bancada = novaBancada();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

interface ComModelo {
  readonly cena: Cena;
  readonly modeloId: string;
}

async function comModelo(config: MapeamentoCsv = GENERICO): Promise<ComModelo> {
  const cena = await novaCena(bancada);
  return { cena, modeloId: (await criarModeloOk(cena, { config })).id };
}

const situacoes = async (cena: Cena, id: string): Promise<readonly string[]> =>
  (await previa(cena, id)).dados.linhas.map(({ situacao }) => situacao);

const TARIFA: LinhaCsv = { valor: -1_290n, texto: 'TARIFA PIX' };
const CAFE: LinhaCsv = { valor: -500n };

describe('da criação à prévia', () => {
  it('guarda a config usada, não informa conta nem saldo (D98) e confirma sem aceite', async () => {
    const { cena, modeloId } = await comModelo();
    const arquivoId = await enviarCsv(cena, csv([TARIFA, { valor: 150_000n, texto: 'PIX' }]));
    const criada = await criarOk(cena, { arquivoId, mapeamentoId: modeloId });
    expect(criada).toMatchObject({ formato: 'csv', mapeamento: GENERICO, status: 'processando' });
    await processar(cena, criada.id);
    const { dados } = await previa(cena, criada.id);
    expect(dados).toMatchObject({
      status: 'pronta',
      mapeamento: GENERICO,
      contaDoArquivo: { situacao: 'nao_informada', lida: null, outras: [] },
      saldoInformado: null,
      contadores: { novas: 2, ignoradas: 1 },
    });
    // O cabeçalho aparece como ignorada: nada some calado.
    expect(dados.linhas.map(({ valor, motivo }) => valor ?? motivo)).toEqual([
      'sem_lancamento',
      '-12.90',
      '1500.00',
    ]);
    expect((await confirmarOk(cena, criada.id)).resultado.novas).toBe(2);
    expect(await ativasDa(cena)).toEqual({ soma: 148_710, linhas: 2 });
    const depois = { status: 'processando', contaId: cena.contaId, arquivoId, formato: 'csv' };
    expect((await auditoriasDe(criada.id))[0]).toMatchObject({
      acao: 'importacao.criar',
      depois: { ...depois, mapeamentoId: modeloId },
    });
  });

  it.each<[string, MapeamentoCsv['valor'], string[]]>([
    ['com sinal', { modo: 'com_sinal', coluna: 'V' }, ['V', '-200,00', '50,00']],
    ['com D ou C', { modo: 'com_dc', coluna: 'V', colunaDaLetra: 'T' }, ['V;T', '200,00;D', '50,00;C']],
    [
      'débito e crédito',
      { modo: 'debito_credito', colunaDeDebito: 'Deb', colunaDeCredito: 'Cred' },
      ['Deb;Cred', '200,00;', ';50,00'],
    ],
  ])('valor %s: -20000 e +5000', async (_forma, valor, [titulos = '', saida = '', entrada = '']) => {
    const { cena, modeloId } = await comModelo({ ...GENERICO, valor });
    const texto = `Data;Histórico;${titulos}\n10/12/2026;A;${saida}\n10/12/2026;B;${entrada}`;
    const { dados } = await previa(cena, await importarCsv(cena, texto, modeloId), { situacao: 'nova' });
    expect(dados.linhas.map((linha) => linha.valor)).toEqual(['-200.00', '50.00']);
  });

  it('mudar e desativar o modelo não alcança a que está processando nem a que já existe', async () => {
    const { cena, modeloId: id } = await comModelo();
    const antiga = await importarCsv(cena, csv([CAFE]), id);
    await confirmarOk(cena, antiga);
    const criada = await criarOk(cena, { arquivoId: await enviarCsv(cena, csv([TARIFA])), mapeamentoId: id });
    const config = { ...GENERICO, colunaDaData: 'Dia', separador: ',' };
    await alterarModeloOk(cena, { id, versao: 1, config, ativo: false });
    await processar(cena, criada.id);
    const { dados } = await previa(cena, criada.id);
    expect(dados).toMatchObject({ status: 'pronta', mapeamento: GENERICO, contadores: { novas: 1 } });
    expect((await previa(cena, antiga)).dados.mapeamento).toEqual(GENERICO);
  });
});

describe('arquivo que não serve', () => {
  it.each([
    ['falta uma coluna', 'Data;Histórico\n10/12/2026;SEGREDO', 'coluna_ausente'],
    [
      'a coluna aparece duas vezes',
      'Data;Histórico;Valor;Valor\n10/12/2026;SEGREDO;1,00;1,00',
      'coluna_repetida',
    ],
    ['é um OFX', ofx([{ valor: 100n, memo: 'SEGREDO' }]), 'coluna_ausente'],
  ])('%s → falhou com o código', async (_caso, texto, codigo) => {
    const { cena, modeloId } = await comModelo();
    const { dados } = await previa(cena, await importarCsv(cena, texto, modeloId));
    expect(dados).toMatchObject({ status: 'falhou', falha: { codigo, erros: [] }, mapeamento: GENERICO });
    expect(JSON.stringify(dados)).not.toContain('SEGREDO');
  });

  it('erro de linha: linha, código e campo, sem o conteúdo', async () => {
    const { cena, modeloId } = await comModelo({ ...GENERICO, separador: ',' });
    const texto = 'Data,Histórico,Valor\n10/12/2026,A,"-20,50"\n10/12/2026,SEGREDO,-20\nSEGREDO,B,"1,00"';
    const { dados } = await previa(cena, await importarCsv(cena, texto, modeloId));
    expect(dados.falha).toEqual({
      codigo: 'linhas_com_erro',
      erros: [
        { linha: 3, posicao: 3, codigo: 'valor_sem_centavos', campo: 'valor' },
        { linha: 4, posicao: 4, codigo: 'data_invalida', campo: 'data' },
      ],
    });
    expect(JSON.stringify(dados)).not.toContain('SEGREDO');
  });

  it('config gravada que não é um mapeamento: falhou, visível e com a conta livre', async () => {
    const { cena, modeloId } = await comModelo();
    const arquivoId = await enviarCsv(cena, csv([CAFE]));
    const { id } = await criarOk(cena, { arquivoId, mapeamentoId: modeloId });
    const x = await dono.connect();
    try {
      await x.query('begin');
      await x.query(`set local session_replication_role = 'replica'`);
      await x.query(`update importacoes_extrato set mapeamento = '{"a":1}' where id = $1`, [id]);
      await x.query('commit');
    } finally {
      x.release();
    }
    await processar(cena, id);
    expect((await previa(cena, id)).dados).toMatchObject({
      status: 'falhou',
      falha: { codigo: 'mapeamento_invalido', erros: [] },
      mapeamento: null,
    });
    await criarOk(cena, { arquivoId, mapeamentoId: modeloId });
  });
});

describe('recusas ao criar', () => {
  it('422 com o modelo inexistente, de outra empresa, de outra conta ou inativo', async () => {
    const [{ cena, modeloId }, alheio] = [await comModelo(), await comModelo()];
    const deOutraConta = await criarModeloOk(cena, { contaId: cena.outraContaId });
    await alterarModeloOk(cena, { id: modeloId, versao: 1, ativo: false });
    const arquivoId = await enviarCsv(cena, csv([CAFE]));
    const casos = [
      [cena.contaId, 'mapeamento_csv_inexistente'],
      [alheio.modeloId, 'mapeamento_csv_inexistente'],
      [deOutraConta.id, 'mapeamento_csv_de_outra_conta'],
      [modeloId, 'mapeamento_csv_inativo'],
    ];
    for (const [mapeamentoId, codigo] of casos) {
      const resposta = await criar(cena, { arquivoId, mapeamentoId });
      expect(resposta.status).toBe(422);
      expect(erroSemRequestId(resposta)).toMatchObject({ codigo, detalhes: { mapeamentoId } });
    }
    await criarOk(cena, { arquivoId, mapeamentoId: deOutraConta.id, contaId: cena.outraContaId });
  });

  it('422 com o arquivo de outro formato; .txt serve para os dois', async () => {
    const { cena, modeloId: mapeamentoId } = await comModelo();
    const [emOfx, emCsv] = [await enviar(cena, ofx([CAFE])), await enviarCsv(cena, csv([CAFE]))];
    const casos = [
      { corpo: { arquivoId: emOfx, mapeamentoId }, esperado: 'text/csv, text/plain' },
      { corpo: { arquivoId: emCsv }, esperado: 'application/x-ofx, text/plain' },
    ];
    for (const { corpo, esperado } of casos) {
      const resposta = await criar(cena, corpo);
      expect(resposta.status).toBe(422);
      expect(erroSemRequestId(resposta)).toMatchObject({
        codigo: 'arquivo_de_outro_formato',
        detalhes: { campo: 'arquivoId', esperado },
      });
    }
    const txt = { mime: 'text/plain' } as const;
    const { id } = await criarOk(cena, { arquivoId: await enviar(cena, csv([CAFE]), txt), mapeamentoId });
    await descartarOk(cena, id);
    await criarOk(cena, { arquivoId: await enviar(cena, ofx([CAFE]), txt) });
  });

  it('400 com a config no corpo: o cliente só manda o id do modelo', async () => {
    const { cena, modeloId: mapeamentoId } = await comModelo();
    const arquivoId = await enviarCsv(cena, csv([CAFE]));
    const resposta = await criar(cena, { arquivoId, mapeamentoId, mapeamento: GENERICO });
    expect([resposta.status, erroSemRequestId(resposta).codigo]).toEqual([400, 'validacao']);
  });
});

describe('RN-07c: duplicidade', () => {
  it('cenários 22 e 23: dois cafés de -500 no dia; aceitos, o mesmo arquivo vem todo já importado', async () => {
    const { cena, modeloId } = await comModelo();
    const texto = csv([CAFE, CAFE]);
    const id = await importarCsv(cena, texto, modeloId);
    expect(await situacoes(cena, id)).toEqual(['ignorada', 'nova', 'possivel_duplicada']);
    await aceitarTudo(cena, id);
    expect(await ativasDa(cena)).toEqual({ soma: -1_000, linhas: 2 });
    const denovo = await importarCsv(cena, texto, modeloId);
    expect(await situacoes(cena, denovo)).toEqual(['ignorada', 'ja_importada', 'ja_importada']);
  });

  it('cenário 24: um café gravado e o arquivo do dia inteiro traz dois', async () => {
    const { cena, modeloId } = await comModelo();
    await confirmarOk(cena, await importarCsv(cena, csv([CAFE]), modeloId));
    const id = await importarCsv(cena, csv([CAFE, CAFE]), modeloId);
    expect(await situacoes(cena, id)).toEqual(['ignorada', 'ja_importada', 'possivel_duplicada']);
  });

  it('cenário 26: CSV depois de OFX, com o mesmo texto e com outro', async () => {
    const { cena, modeloId } = await comModelo();
    const gravado = ofx([{ valor: -1_290n, fitid: 'A1', memo: 'TARIFA PIX' }]);
    await confirmarOk(cena, await importar(cena, gravado));
    const igual = await importarCsv(cena, csv([TARIFA]), modeloId);
    expect(await situacoes(cena, igual)).toEqual(['ignorada', 'ja_importada']);
    await descartarOk(cena, igual);
    const outro = await importarCsv(cena, csv([{ ...TARIFA, texto: 'TAR PIX' }]), modeloId);
    expect((await previa(cena, outro)).dados.linhas[1]).toMatchObject({
      situacao: 'possivel_duplicada',
      motivo: 'mesma_data_e_valor',
      valor: '-12.90',
    });
  });

  it('OFX depois de CSV: o mesmo lançamento não entra duas vezes', async () => {
    const { cena, modeloId } = await comModelo();
    await confirmarOk(cena, await importarCsv(cena, csv([TARIFA]), modeloId));
    const linhas = ['TARIFA PIX', 'TAR PIX'].map((memo, i) => ({
      valor: -1_290n,
      fitid: `A${String(i)}`,
      memo,
    }));
    const id = await importar(cena, ofx(linhas.slice(0, 1)));
    expect(await situacoes(cena, id)).toEqual(['ja_importada']);
    await descartarOk(cena, id);
    expect(await situacoes(cena, await importar(cena, ofx(linhas.slice(1))))).toEqual(['possivel_duplicada']);
  });

  it('desfazer o CSV aponta para reimportar o OFX que contava com ele', async () => {
    const { cena, modeloId } = await comModelo();
    const doCsv = await importarCsv(cena, csv([TARIFA]), modeloId);
    await confirmarOk(cena, doCsv);
    const doOfx = await importar(cena, ofx([{ valor: -1_290n, fitid: 'A1', memo: 'TARIFA PIX' }]));
    await confirmarOk(cena, doOfx);
    const desfeita = await desfazerOk(cena, doCsv);
    expect(desfeita).toMatchObject({ formato: 'csv', linhasAnuladas: 1 });
    expect(desfeita.reimportar).toMatchObject([{ importacaoId: doOfx, linhas: 1 }]);
    expect(await ativasDa(cena)).toEqual({ soma: 0, linhas: 0 });
  });
});

it('D100: 10.000 linhas de CSV viram prévia e entram dentro do prazo', async () => {
  const { cena, modeloId } = await comModelo();
  const linhas = Array.from({ length: 10_000 }, (_, i) => ({ valor: -1n, texto: `L${String(i)}` }));
  const inicio = performance.now();
  const id = await importarCsv(cena, csv(linhas), modeloId);
  expect((await confirmarOk(cena, id)).resultado.novas).toBe(10_000);
  expect(performance.now() - inicio).toBeLessThan(30_000);
  expect(await ativasDa(cena)).toEqual({ soma: -10_000, linhas: 10_000 });
}, 60_000);
