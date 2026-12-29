// S7.5 (QA) · o CSV no pg-boss real: evento repetido, dois workers e o arquivo que não se lê, sem conteúdo do extrato
// em resposta, log, fila, evento ou auditoria.
import { afterAll, afterEach, beforeEach, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { ativasDa } from './apoio-das-acoes.js';
import {
  auditoriasDe,
  type Cena,
  confirmarOk,
  criarOk,
  encerrarBancadas,
  linhasGravadas,
  novaBancada,
  novaCena,
  previa,
} from './apoio-das-importacoes.js';
import { criarModeloOk, csv, enviarCsv, GENERICO } from './apoio-do-csv.js';
import {
  apagarFila,
  desligarWorkers,
  errosDe,
  esperarEstados,
  esvaziarOutbox,
  FILA,
  ligar,
  naFila,
} from './apoio-do-worker.js';

beforeEach(apagarFila);
afterEach(desligarWorkers);
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

const ARQUIVO = csv([
  { valor: 150_000n, texto: 'PIX SEGREDO' },
  { valor: -1_290n, texto: 'TARIFA' },
]);

async function pedir(cena: Cena, texto: string): Promise<string> {
  const { id: mapeamentoId } = await criarModeloOk(cena);
  return (await criarOk(cena, { arquivoId: await enviarCsv(cena, texto), mapeamentoId })).id;
}

it('um job por importação, só com ids; o evento repetido não muda nada', async () => {
  const cena = await novaCena(novaBancada());
  const worker = await ligar(cena);
  const id = await pedir(cena, ARQUIVO);
  await esvaziarOutbox(worker);
  await esperarEstados('completed');
  const [criada] = worker.entregues;
  if (criada === undefined) throw new Error('O evento da criação não saiu do outbox.');
  await worker.destino.entregar(criada);
  const { organizacaoId, usuarioId } = cena;
  const dadosDoJob = { importacaoId: id, organizacaoId, usuarioId };
  expect((await naFila()).map(({ dados }) => dados)).toEqual([dadosDoJob]);

  // Outro job da mesma importação, depois da prévia pronta: sai sem gravar.
  await worker.agendador.enfileirar({ fila: FILA, dados: dadosDoJob, chaveUnica: 'repetido' });
  await esperarEstados('completed', 'completed');
  expect(await linhasGravadas(id)).toBe(3);
  const { dados } = await previa(cena, id);
  expect(dados).toMatchObject({ status: 'pronta', versao: 2, mapeamento: GENERICO });
  expect(dados.linhas.map(({ valor }) => valor)).toEqual([null, '1500.00', '-12.90']);
  await confirmarOk(cena, id);
  expect(await ativasDa(cena)).toEqual({ soma: 148_710, linhas: 2 });
  expect(worker.rastreador.erros).toEqual([]);
}, 60_000);

it('dois workers, dois jobs da mesma importação: uma prévia só, sem falha', async () => {
  const cena = await novaCena(novaBancada());
  const [um, dois] = [await ligar(cena), await ligar(cena)];
  const importacaoId = await pedir(cena, ARQUIVO);
  const dados = { importacaoId, organizacaoId: cena.organizacaoId, usuarioId: cena.usuarioId };
  await Promise.all([
    um.agendador.enfileirar({ fila: FILA, dados, chaveUnica: 'primeira' }),
    dois.agendador.enfileirar({ fila: FILA, dados, chaveUnica: 'segunda' }),
  ]);
  await esperarEstados('completed', 'completed');
  expect(await linhasGravadas(importacaoId)).toBe(3);
  expect((await previa(cena, importacaoId)).dados).toMatchObject({ status: 'pronta', versao: 2 });
  expect([...um.rastreador.erros, ...dois.rastreador.erros]).toEqual([]);
}, 60_000);

it('D100: arquivo ilegível falha de vez, com linha e código e sem conteúdo em lugar nenhum', async () => {
  const cena = await novaCena(novaBancada());
  const worker = await ligar(cena);
  const linhas = [
    'Data;Histórico;Valor',
    '10/12/2026;PIX SEGREDO;1.50,00',
    '31/02/2026;SEGREDO;-987,65',
    '10/12/2026;SEGREDO;;987,65',
    '10/12/2026;BOA SEGREDO;-987,65',
  ];
  const id = await pedir(cena, linhas.join('\r\n'));
  await esvaziarOutbox(worker);
  // `completed`, e não `retry`: tentar de novo não conserta o arquivo.
  await esperarEstados('completed');
  await esvaziarOutbox(worker);
  const { dados } = await previa(cena, id);
  expect(dados.falha).toEqual({
    codigo: 'linhas_com_erro',
    erros: [
      { linha: 2, posicao: 2, codigo: 'valor_invalido', campo: 'valor' },
      { linha: 3, posicao: 3, codigo: 'data_invalida', campo: 'data' },
      { linha: 4, posicao: 4, codigo: 'colunas_a_mais', campo: null },
    ],
  });
  expect(await linhasGravadas(id)).toBe(0);
  const payloads = worker.entregues.map(({ payload }) => payload);
  const saiu = [dados, worker.log, errosDe(worker), await naFila(), payloads, await auditoriasDe(id)];
  for (const reservado of ['SEGREDO', '987,65', '987.65', '1.50,00', '31/02/2026']) {
    expect(JSON.stringify(saiu)).not.toContain(reservado);
  }
}, 60_000);
