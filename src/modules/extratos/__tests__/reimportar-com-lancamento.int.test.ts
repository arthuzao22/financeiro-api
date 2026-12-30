// S7.8a (QA) · RN-07c: o caminho inteiro com arquivo de verdade, OFX e CSV: importar, lançar pela linha,
// desconciliar, esbarrar na trava, estornar, desfazer, importar o MESMO arquivo e lançar de novo. No fim, o
// dinheiro saiu uma vez só. Valores em centavos.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { mudarConta } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { centavosEm, incoerenciasNa } from '../../baixas/__tests__/apoio-do-estorno.js';
import { criacaoRecusada, criarOk, livroNa } from '../../conciliacao/__tests__/apoio-da-criacao.js';
import { type Cena, novaCenaDeConciliacao } from '../../conciliacao/__tests__/apoio-das-sugestoes.js';
import {
  type Bancada,
  confirmarOk,
  descartarOk,
  desfazerOk,
  encerrarBancadas,
  importar,
  novaBancada,
  ofx,
  previa,
} from './apoio-das-importacoes.js';
import { criarModeloOk, csv, importarCsv } from './apoio-do-csv.js';
import { estornarNoDia, presaPor, SALDO, soltaDe, TARIFA } from './apoio-do-lancamento-solto.js';

let bancada: Bancada;
beforeAll(() => {
  bancada = novaBancada();
});
afterAll(async () => {
  await encerrarBancadas();
  await encerrarTudo();
  await encerrarPools();
});

type ComArquivo = Cena & Bancada;
type Importador = (cena: ComArquivo) => Promise<() => Promise<string>>;

const VALORES = [TARIFA, 50_000n, -990n];
const TOTAL = VALORES.length;

const peloOfx: Importador = async (cena) => {
  const texto = ofx(VALORES.map((valor, i) => ({ valor, fitid: `R${String(i)}`, memo: 'TARIFA' })));
  return Promise.resolve(async () => importar(cena, texto));
};
const peloCsv: Importador = async (cena) => {
  const { id } = await criarModeloOk(cena);
  const texto = csv(VALORES.map((valor) => ({ valor, texto: 'TARIFA' })));
  return async () => importarCsv(cena, texto, id);
};

/** A conta da cena com os dados que o OFX traz. */
async function novaCenaComArquivo(): Promise<ComArquivo> {
  const cena = await novaCenaDeConciliacao(bancada.app);
  await mudarConta(cena.contaId, { banco_codigo: '999', agencia: '0001', conta: '12345-6' }, dono);
  return { ...cena, ...bancada };
}

async function linhaDaTarifa(importacaoId: string): Promise<string> {
  const { rows } = await dono.query<{ id: string }>(
    'select id from extrato_linhas where importacao_id = $1 and valor * 100 = $2',
    [importacaoId, TARIFA.toString()],
  );
  expect(rows).toHaveLength(1);
  return rows[0]?.id ?? '';
}

/** Vivas: nem estornadas nem estorno. */
async function vivasNa(empresa: string): Promise<string[]> {
  const { rows } = await dono.query<{ id: string }>(
    `select m.id from movimentacoes m where m.organizacao_id = $1 and m.tipo <> 'estorno'
        and not exists (select 1 from movimentacoes e where e.estorno_de_id = m.id)`,
    [empresa],
  );
  return rows.map(({ id }) => id);
}

it.each([
  ['OFX', peloOfx],
  ['CSV', peloCsv],
])('16 e 17, %s: o mesmo arquivo importado de novo termina com um lançamento só', async (_nome, preparar) => {
  const cena = await novaCenaComArquivo();
  const enviarDeNovo = await preparar(cena);
  const primeira = await enviarDeNovo();
  await confirmarOk(cena, primeira);
  const linha = await linhaDaTarifa(primeira);
  const antiga = await soltaDe(cena, linha);
  await presaPor(cena, linha, [antiga]);

  // Com a importação de pé, o arquivo repetido não traz linha nova.
  const repetida = await enviarDeNovo();
  const { contadores } = (await previa(cena, repetida)).dados;
  expect(contadores).toMatchObject({ novas: 0, jaImportadas: TOTAL });
  await descartarOk(cena, repetida);

  await estornarNoDia(cena, antiga);
  expect((await desfazerOk(cena, primeira)).linhasAnuladas).toBe(TOTAL);
  expect(await centavosEm(cena.contaId)).toBe(SALDO);

  const segunda = await enviarDeNovo();
  expect((await confirmarOk(cena, segunda)).contadores).toMatchObject({ novas: TOTAL });
  const nova = await linhaDaTarifa(segunda);
  expect(nova).not.toBe(linha);
  const { movimentacao } = await criarOk(cena, nova);
  expect(await criacaoRecusada(cena, nova)).toMatchObject({ codigo: 'linha_ja_conciliada' });

  expect(await vivasNa(cena.empresa)).toEqual([movimentacao.id]);
  expect(await livroNa(cena.empresa)).toHaveLength(3);
  expect(await centavosEm(cena.contaId)).toBe(SALDO + TARIFA);
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
});
