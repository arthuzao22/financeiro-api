// S7.5 (QA) · bordas dos modelos de CSV: config no limite, config adulterada direto no banco, empresa trocada e
// acesso, com a prova de que nada foi gravado.
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { MapeamentosCsvRepository } from '../repositories/mapeamentos-csv.repository.js';
import { resumo, retratoDa } from './apoio-das-acoes.js';
import {
  type Bancada,
  criar,
  criarOk,
  descartarOk,
  encerrarBancadas,
  novaBancada,
  novaCena,
  previa,
  processar,
  sessaoCom,
} from './apoio-das-importacoes.js';
import {
  alterarModelo,
  criarModelo,
  criarModeloOk,
  csv,
  enviarCsv,
  GENERICO,
  importarCsv,
  lerModelos,
  modeloDe,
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

const CAFE = csv([{ valor: -500n }]);

describe('config no limite', () => {
  it('a maior aceita, com acento e euro, é gravada, lida igual e usada na leitura', async () => {
    const cena = await novaCena(bancada);
    const nome = (i: number): string => `Ç€${String(i).padStart(2, '0')}${'ã'.repeat(96)}`;
    const descricoes = Array.from({ length: 10 }, (_, i) => nome(i));
    const config: MapeamentoCsv = {
      ...GENERICO,
      linhaDoCabecalho: 100,
      colunaDaData: nome(10),
      colunasDaDescricao: descricoes,
      colunaDoDocumento: nome(11),
      valor: { modo: 'debito_credito', colunaDeDebito: nome(12), colunaDeCredito: nome(13) },
    };
    const modelo = await criarModeloOk(cena, { config });
    expect(modeloDe(await lerModelos(cena, `/${modelo.id}`)).config).toEqual(config);
    const cabecalho = [nome(10), ...descricoes, nome(11), nome(12), nome(13)].join(';');
    const linha = ['10/12/2026', ...descricoes.map((_, i) => `D${String(i)}`), '77', '12,90', ''].join(';');
    const texto = `${'\n'.repeat(99)}${cabecalho}\n${linha}`;
    const id = await importarCsv(cena, texto, modelo.id);
    const { dados } = await previa(cena, id, { situacao: 'nova' });
    expect(dados.mapeamento).toEqual(config);
    expect(dados.linhas).toMatchObject([
      { valor: '-12.90', documento: '77', descricao: 'D0 D1 D2 D3 D4 D5 D6 D7 D8 D9' },
    ]);
  });
});

const adulterar = async (tabela: string, coluna: string, [id, config]: [string, object]): Promise<void> =>
  comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(`update ${tabela} set ${coluna} = $2 where id = $1`, [id, config]);
  });

const ADULTERADAS: readonly [string, object][] = [
  ['objeto vazio', {}],
  ['separador fora da lista', { ...GENERICO, separador: 'SEGREDO' }],
  ['cabeçalho na linha 0', { ...GENERICO, linhaDoCabecalho: 0 }],
  ['modo desconhecido', { ...GENERICO, valor: { modo: 'SEGREDO', coluna: 'Valor' } }],
];

describe('config adulterada direto no banco', () => {
  it.each(ADULTERADAS)('na importação, %s: falhou, e a conta fica livre', async (_caso, config) => {
    const cena = await novaCena(bancada);
    const { id: mapeamentoId } = await criarModeloOk(cena);
    const arquivoId = await enviarCsv(cena, CAFE);
    const { id } = await criarOk(cena, { arquivoId, mapeamentoId });
    await adulterar('importacoes_extrato', 'mapeamento', [id, config]);
    await processar(cena, id);
    const { dados } = await previa(cena, id);
    expect(dados).toMatchObject({
      status: 'falhou',
      falha: { codigo: 'mapeamento_invalido', erros: [] },
      mapeamento: null,
      linhas: [],
    });
    await criarOk(cena, { arquivoId, mapeamentoId });
  });

  it('na importação, valor lido da coluna da data: erro de linha, nunca um lançamento', async () => {
    const cena = await novaCena(bancada);
    const { id: mapeamentoId } = await criarModeloOk(cena);
    const { id } = await criarOk(cena, { arquivoId: await enviarCsv(cena, CAFE), mapeamentoId });
    const config = { ...GENERICO, valor: { modo: 'com_sinal', coluna: 'Data' } };
    await adulterar('importacoes_extrato', 'mapeamento', [id, config]);
    await processar(cena, id);
    expect((await previa(cena, id)).dados.falha).toEqual({
      codigo: 'linhas_com_erro',
      erros: [{ linha: 2, posicao: 2, codigo: 'valor_invalido', campo: 'valor' }],
    });
  });

  it.each(ADULTERADAS)('no cadastro, %s: nada é importado nem gravado com ela', async (_caso, config) => {
    const cena = await novaCena(bancada);
    const { id } = await criarModeloOk(cena);
    const arquivoId = await enviarCsv(cena, CAFE);
    await adulterar('mapeamentos_csv', 'config', [id, config]);
    const antes = await retratoDa(cena);
    for (const resposta of [
      await criar(cena, { arquivoId, mapeamentoId: id }),
      await lerModelos(cena),
      await lerModelos(cena, `/${id}`),
      await alterarModelo(cena, { id, versao: 1, nome: 'Outro' }),
    ]) {
      expect(resumo(resposta)).toBe('500 erro_interno');
      expect(JSON.stringify(resposta.body)).not.toContain('SEGREDO');
    }
    expect(await retratoDa(cena)).toEqual(antes);
  });

  it('modelo antigo com a coluna em dois papéis: desativa, mas não muda ligado nem volta', async () => {
    const cena = await novaCena(bancada);
    const { id } = await criarModeloOk(cena);
    const emConflito = { ...GENERICO, valor: { modo: 'com_sinal', coluna: GENERICO.colunaDaData } };
    await adulterar('mapeamentos_csv', 'config', [id, emConflito]);
    const recusa = '422 mapeamento_csv_coluna_em_conflito';
    expect(resumo(await alterarModelo(cena, { id, versao: 1, nome: 'Outro' }))).toBe(recusa);
    expect((await alterarModelo(cena, { id, versao: 1, ativo: false })).status).toBe(200);
    expect(resumo(await alterarModelo(cena, { id, versao: 2, ativo: true }))).toBe(recusa);
  });
});

describe('empresa trocada', () => {
  it('o repositório filtra a empresa por conta própria, também onde o RLS deixa ver todas', async () => {
    const [cena, outra] = [await novaCena(bancada), await novaCena(bancada)];
    const [meu, alheio] = [await criarModeloOk(cena), await criarModeloOk(outra)];
    const { organizacaoId } = cena;
    const repositorio = new MapeamentosCsvRepository();
    const campos = { nome: 'Invadido', config: GENERICO, ativo: false };
    await banco.comSistema(async (tx) => {
      const chave = { organizacaoId, id: alheio.id };
      expect(await repositorio.listar(tx, { organizacaoId })).toMatchObject([{ id: meu.id }]);
      expect(await repositorio.obter(tx, chave)).toBeNull();
      expect(await repositorio.travar(tx, chave)).toBeNull();
      expect(await repositorio.atualizar(tx, { ...chave, versao: 1, campos })).toBeNull();
    });
    expect(modeloDe(await lerModelos(outra, `/${alheio.id}`))).toEqual(alheio);
  });

  it('conta, arquivo e modelo de outra empresa em cada rota: 422 sem gravar, ou fora da lista', async () => {
    const [cena, outra] = [await novaCena(bancada), await novaCena(bancada)];
    const [meu, alheio] = [
      await criarModeloOk(cena),
      await criarModeloOk(outra, { nome: 'Alheio', contaId: outra.contaId }),
    ];
    const [arquivoId, arquivoAlheio] = [await enviarCsv(cena, CAFE), await enviarCsv(outra, CAFE)];
    const antes = [await retratoDa(cena), await retratoDa(outra)];
    const pedidos: [Response, string][] = [
      [await criar(cena, { arquivoId, mapeamentoId: alheio.id }), '422 mapeamento_csv_inexistente'],
      [await criar(cena, { arquivoId: arquivoAlheio, mapeamentoId: meu.id }), '422 arquivo_inexistente'],
      [
        await criar(cena, { arquivoId, mapeamentoId: meu.id, contaId: outra.contaId }),
        '422 conta_inexistente',
      ],
      [await criarModelo(cena, { nome: 'X', contaId: outra.contaId }), '422 conta_inexistente'],
      [await alterarModelo(cena, { id: alheio.id, versao: 1, config: GENERICO }), '404 nao_encontrado'],
      [await lerModelos(cena, `/${alheio.id}`), '404 nao_encontrado'],
    ];
    expect(pedidos.map(([resposta]) => resumo(resposta))).toEqual(pedidos.map(([, esperado]) => esperado));
    // Filtrar por conta alheia não diz se ela existe: só os gerais da própria empresa.
    expect((await lerModelos(cena, `?contaId=${outra.contaId}`)).body).toEqual({ dados: [meu] });
    expect([await retratoDa(cena), await retratoDa(outra)]).toEqual(antes);
  });
});

describe('acesso', () => {
  it('sem o módulo bancário, toda rota responde 403 modulo_inativo', async () => {
    const cena = await novaCena(bancada, []);
    const { rows } = await dono.query<{ id: string }>(
      `insert into mapeamentos_csv (id, organizacao_id, nome, config)
       values (gen_random_uuid(), $1, 'Antigo', $2) returning id`,
      [cena.organizacaoId, GENERICO],
    );
    const id = rows[0]?.id ?? '';
    const respostas = [
      await lerModelos(cena),
      await lerModelos(cena, '/generico'),
      await lerModelos(cena, `/${id}`),
      await criarModelo(cena),
      await alterarModelo(cena, { id, versao: 1, ativo: false }),
      await criar(cena, { arquivoId: id, mapeamentoId: id }),
    ];
    expect(respostas.map(resumo)).toEqual(respostas.map(() => '403 modulo_inativo'));
  });

  it('a permissão dada à pessoa abre o cadastro; tirada, fecha, e o CSV também não é importado', async () => {
    const cena = await novaCena(bancada);
    const { id: mapeamentoId } = await criarModeloOk(cena);
    const arquivoId = await enviarCsv(cena, CAFE);
    const com = await sessaoCom(cena, { papel: 'operador', extras: ['extratos.importar'] });
    expect(resumo(await criarModelo(cena, { nome: 'Do operador' }, { sessao: com }))).toBe('201');
    const sem = await sessaoCom(cena, { papel: 'financeiro', negadas: ['extratos.importar'] });
    const respostas = [
      await lerModelos(cena, '', { sessao: sem }),
      await criarModelo(cena, { nome: 'Y' }, { sessao: sem }),
      await criar(cena, { arquivoId, mapeamentoId }, { sessao: sem }),
    ];
    expect(respostas.map(resumo)).toEqual(respostas.map(() => '403 sem_permissao'));
    await descartarOk(cena, (await criarOk(cena, { arquivoId, mapeamentoId })).id);
  });
});

it('caractere Unicode quebrado no nome da coluna: 400, e não erro do banco', async () => {
  const cena = await novaCena(bancada);
  const config = { ...GENERICO, colunaDaData: 'Data\ud800' };
  expect(resumo(await criarModelo(cena, { config }))).toBe('400 json_invalido');
});
