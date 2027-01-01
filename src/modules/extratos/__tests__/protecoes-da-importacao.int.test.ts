// S7.F4 · os limites da importação (por dia, de modelos e de escritas) e o texto do extrato sem caractere invisível.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroSemRequestId } from '../../auth/__tests__/cenario-de-auth.js';
import { MAXIMO_DE_IMPORTACOES_POR_DIA } from '../services/importacoes.service.js';
import { MAXIMO_DE_MAPEAMENTOS_CSV } from '../services/mapeamentos-csv.service.js';
import {
  type Bancada,
  type Cena,
  criar,
  criarOk,
  encerrarBancadas,
  enviar,
  importar,
  novaBancada,
  novaCena,
  ofx,
  previa,
} from './apoio-das-importacoes.js';
import {
  alterarModelo,
  alterarModeloOk,
  criarModelo,
  criarModeloOk,
  GENERICO,
  lerModelos,
} from './apoio-do-csv.js';

const CRIADA = 201;
const RECUSADA = 422;
const TARIFA = ofx([{ valor: -1_290n }]);

let bancada: Bancada;
beforeAll(() => {
  bancada = novaBancada();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

/** Descartadas ou com falha, pedidas `antes` do começo do dia da empresa (`0 s`: no primeiro instante dele). */
async function jaPedidas(cena: Cena, quantas: number, antes = '0 s'): Promise<void> {
  const { organizacaoId, contaId, usuarioId } = cena;
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `insert into importacoes_extrato (id, organizacao_id, conta_id, arquivo_id, formato, status, falha_codigo,
                                        criada_por, created_at)
       select gen_random_uuid(), o.id, $2, gen_random_uuid(), 'ofx',
              case when n % 2 = 0 then 'descartada' else 'falhou' end,
              case when n % 2 = 0 then null else 'arquivo_malformado' end, $3,
              date_trunc('day', now() at time zone o.fuso) at time zone o.fuso - $5::interval
         from organizacoes o, generate_series(1, $4::int) n where o.id = $1`,
      [organizacaoId, contaId, usuarioId, quantas, antes],
    );
  });
}

const quantasImportacoes = async ({ organizacaoId }: Cena): Promise<number> => {
  const { rows } = await dono.query<{ n: number }>(
    'select count(*)::int as n from importacoes_extrato where organizacao_id = $1',
    [organizacaoId],
  );
  return rows[0]?.n ?? -1;
};

describe('limite diário de importações', () => {
  it('contam as descartadas e as que falharam, em qualquer conta; outra empresa não é afetada', async () => {
    const cena = await novaCena(bancada);
    await jaPedidas(cena, MAXIMO_DE_IMPORTACOES_POR_DIA);
    const arquivoId = await enviar(cena, TARIFA);
    const resposta = await criar(cena, { arquivoId, contaId: cena.outraContaId });
    expect(resposta.status).toBe(RECUSADA);
    expect(erroSemRequestId(resposta)).toMatchObject({
      codigo: 'limite_diario_de_importacoes',
      detalhes: { limite: MAXIMO_DE_IMPORTACOES_POR_DIA },
    });
    expect(await quantasImportacoes(cena)).toBe(MAXIMO_DE_IMPORTACOES_POR_DIA);

    const outra = await novaCena(bancada);
    await criarOk(outra, { arquivoId: await enviar(outra, TARIFA) });
  });

  it('as da véspera, no fuso da empresa, não contam', async () => {
    const cena = await novaCena(bancada);
    await jaPedidas(cena, MAXIMO_DE_IMPORTACOES_POR_DIA, '1 s');
    await criarOk(cena, { arquivoId: await enviar(cena, TARIFA) });
  });

  it('o dia é o do fuso da empresa, também num que o banco não conhece', async () => {
    const cena = await novaCena(bancada);
    await dono.query(`update organizacoes set fuso = 'Pacific/Kiritimati' where id = $1`, [
      cena.organizacaoId,
    ]);
    await jaPedidas(cena, MAXIMO_DE_IMPORTACOES_POR_DIA, '1 s');
    await criarOk(cena, { arquivoId: await enviar(cena, TARIFA) });

    const antigo = await novaCena(bancada);
    await dono.query(`update organizacoes set fuso = 'Europe/Kiev' where id = $1`, [antigo.organizacaoId]);
    await criarOk(antigo, { arquivoId: await enviar(antigo, TARIFA) });
  });

  it('duas ao mesmo tempo, em contas diferentes, com uma vaga só: uma entra', async () => {
    const cena = await novaCena(bancada);
    await jaPedidas(cena, MAXIMO_DE_IMPORTACOES_POR_DIA - 1);
    const arquivos = [await enviar(cena, TARIFA), await enviar(cena, TARIFA)];
    const contas = [cena.contaId, cena.outraContaId];
    const respostas = await Promise.all(
      arquivos.map(async (arquivoId, i) => criar(cena, { arquivoId, contaId: contas[i] })),
    );
    expect(respostas.map(({ status }) => status).sort()).toEqual([CRIADA, RECUSADA]);
    expect(await quantasImportacoes(cena)).toBe(MAXIMO_DE_IMPORTACOES_POR_DIA);
  });
});

describe('modelos de CSV', () => {
  it('até 200 por empresa, com os inativos; no máximo, ainda se altera', async () => {
    const cena = await novaCena(bancada);
    await dono.query(
      `insert into mapeamentos_csv (id, organizacao_id, nome, config, ativo)
       select gen_random_uuid(), $1, 'Modelo ' || n, $2::jsonb, n % 2 = 0 from generate_series(1, $3::int) n`,
      [cena.organizacaoId, JSON.stringify(GENERICO), MAXIMO_DE_MAPEAMENTOS_CSV - 1],
    );
    const respostas = await Promise.all(['Um', 'Dois'].map(async (nome) => criarModelo(cena, { nome })));
    expect(respostas.map(({ status }) => status).sort()).toEqual([CRIADA, RECUSADA]);
    const recusada = await criarModelo(cena, { nome: 'Mais um' });
    expect(erroSemRequestId(recusada)).toMatchObject({
      codigo: 'mapeamentos_csv_demais',
      detalhes: { limite: MAXIMO_DE_MAPEAMENTOS_CSV },
    });
    const { rows } = await dono.query<{ id: string }>(
      `select id from mapeamentos_csv where organizacao_id = $1 and nome = 'Modelo 2'`,
      [cena.organizacaoId],
    );
    expect(await alterarModeloOk(cena, { id: rows[0]?.id ?? '', versao: 1, ativo: false })).toMatchObject({
      ativo: false,
    });
  });

  it('31ª escrita no minuto: 429; as leituras seguem', async () => {
    const cena = await novaCena(bancada);
    const status: number[] = [];
    for (let i = 0; i < 31; i += 1) status.push((await criarModelo(cena, { config: {} })).status);
    expect(new Set(status.slice(0, -1))).toEqual(new Set([400]));
    expect(status.at(-1)).toBe(429);
    expect((await lerModelos(cena)).status).toBe(200);
  });
});

it('31ª alteração de modelo no minuto: 429, somada às criações', async () => {
  const cena = await novaCena(bancada);
  const { id } = await criarModeloOk(cena);
  const status: number[] = [];
  for (let i = 0; i < 30; i += 1) status.push((await alterarModelo(cena, { id })).status);
  expect(new Set(status.slice(0, -1))).toEqual(new Set([400]));
  expect(status.at(-1)).toBe(429);
});

it('a prévia mostra a descrição e o documento sem o que inverte ou esconde o texto', async () => {
  const cena = await novaCena(bancada);
  const arquivo = ofx([{ valor: -1_290n, memo: 'PAGTO \u202EOIRAROTNOC\u202C\u200B FIM' }]);
  const comDocumento = arquivo.replace('<MEMO>', '<CHECKNUM>12\u202E34\n<MEMO>');
  const id = await importar(cena, comDocumento);
  const { dados } = await previa(cena, id);
  expect(dados.linhas).toMatchObject([{ descricao: 'PAGTO  OIRAROTNOC  FIM', documento: '12 34' }]);
});
