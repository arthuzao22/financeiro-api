// S6.4f2 · QA: corridas do comprovante da baixa (D78): em fila pelo título, sem 5xx. As esperas são por trava.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { auditoriasDosDocumentos } from '../../titulos/__tests__/apoio-de-documentos.js';
import { type Comando, comPausa } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  anexoDo,
  comprovanteNa,
  comprovar,
  estornar,
  resultado,
  tirar,
  vinculosDe,
} from './apoio-do-comprovante.js';
import { naVersaoAtual, postarEm } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  movimentacoesNa,
  novoTitulo,
  pagar,
  PARCELA_T,
  pagarOk,
  type Registrada,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool, e o Postgres tem 100 conexões. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Acao = () => Promise<Response>;

const noTitulo = ({ tituloId }: TituloDaCena): Comando => [
  'select 1 from titulos where id = $1 for update',
  [tituloId],
];
const naConta = ({ contaId }: CenaDePagamento): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];

/** Espera, por consulta, `quantas` conexões deste banco paradas numa trava. */
async function paradas(quantas: number): Promise<void> {
  const contar = async (): Promise<number> => {
    const { rows } = await dono.query<{ total: number }>(
      `select count(*)::int as total from pg_stat_activity
        where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0`,
    );
    return rows[0]?.total ?? 0;
  };
  await expect.poll(contar, { interval: 20, timeout: 5000 }).toBe(quantas);
}

/** As duas param antes de gravar, não importa em qual trava, e só então a pausa solta: vale o resultado. */
async function emFila(pausa: Comando, primeira: Acao, segunda: Acao): Promise<string[]> {
  return comPausa([pausa], async ({ soltar }) => {
    const naFrente = primeira();
    await paradas(1);
    const atras = segunda();
    await paradas(2);
    await soltar();
    return (await Promise.all([naFrente, atras])).map(resultado);
  });
}

/** Quantas respostas de cada resultado, com todas soltas ao mesmo tempo. */
async function soltas(quantas: number, acao: (n: number) => Promise<Response>): Promise<object> {
  const respostas = await Promise.all(Array.from({ length: quantas }, async (_, n) => acao(n)));
  const total: Record<string, number> = {};
  for (const daVez of respostas.map(resultado)) total[daVez] = (total[daVez] ?? 0) + 1;
  return total;
}

interface Paga {
  readonly cena: CenaDePagamento;
  readonly titulo: TituloDaCena;
  readonly registrada: Registrada;
  readonly por: (arquivoId: string) => Promise<Response>;
}

async function comBaixa(): Promise<Paga> {
  const cena = await cenaDePagamento({}, app);
  const titulo = await novoTitulo(cena);
  const registrada = await pagarOk(cena, titulo, { valorPago: '1000.00' });
  const movimentacaoId = registrada.baixa.id;
  const por = async (arquivoId: string): Promise<Response> =>
    comprovar(cena, titulo.tituloId, { arquivoId, movimentacaoId });
  return { cena, titulo, registrada, por };
}

async function novosArquivos(cena: CenaDePagamento, quantos: number): Promise<string[]> {
  return Promise.all(Array.from({ length: quantos }, async () => comprovanteNa(cena)));
}

describe('anexar depois', () => {
  it('o mesmo arquivo ao mesmo tempo → um 201, os outros 409', async () => {
    const { cena, titulo, por } = await comBaixa();
    const [a = '', b = ''] = await novosArquivos(cena, 2);
    const porA = async (): Promise<Response> => por(a);
    expect(await emFila(noTitulo(titulo), porA, porA)).toEqual(['201', '409 anexo_ja_vinculado']);
    expect(await soltas(6, async () => por(b))).toEqual({ '201': 1, '409 anexo_ja_vinculado': 5 });
    expect(await vinculosDe(titulo.tituloId)).toHaveLength(2);
  });

  it('dois arquivos pelo último lugar dos 5 → 201 e 422', async () => {
    const { cena, titulo, por } = await comBaixa();
    const [a = '', b = '', ...quatro] = await novosArquivos(cena, 6);
    for (const arquivoId of quatro) expect(resultado(await por(arquivoId))).toBe('201');
    const respostas = await emFila(
      noTitulo(titulo),
      async () => por(a),
      async () => por(b),
    );
    expect(respostas).toEqual(['201', '422 baixa_com_comprovantes_demais']);
    expect(await vinculosDe(titulo.tituloId)).toHaveLength(5);
  });

  it('oito arquivos soltos na mesma baixa → cinco entram', async () => {
    const { cena, titulo, por } = await comBaixa();
    const arquivos = await novosArquivos(cena, 8);
    const contagem = await soltas(8, async (n) => por(arquivos[n] ?? ''));
    expect(contagem).toEqual({ '201': 5, '422 baixa_com_comprovantes_demais': 3 });
    expect(await vinculosDe(titulo.tituloId)).toHaveLength(5);
  });
});

describe('anexar e cancelar o título com a baixa estornada', () => {
  interface Disputa {
    readonly titulo: TituloDaCena;
    readonly anexar: Acao;
    readonly cancelar: Acao;
  }

  async function disputa(): Promise<Disputa> {
    const { cena, titulo, registrada, por } = await comBaixa();
    await estornar(cena, registrada);
    const { versao } = await naVersaoAtual(titulo);
    const arquivoId = await comprovanteNa(cena);
    const caminho = `/titulos/${titulo.tituloId}/cancelar`;
    const corpo = { versao, justificativa: 'Lançado em duplicidade' };
    return {
      titulo,
      anexar: async () => por(arquivoId),
      cancelar: async () => postarEm(cena, cena.sessao, { caminho, corpo }),
    };
  }

  it('anexar na frente → os dois passam', async () => {
    const { titulo, anexar, cancelar } = await disputa();
    expect(await emFila(noTitulo(titulo), anexar, cancelar)).toEqual(['201', '200']);
    expect(await vinculosDe(titulo.tituloId)).toMatchObject([{ ativo: true }]);
  });

  it('cancelar na frente → o comprovante é recusado', async () => {
    const { titulo, anexar, cancelar } = await disputa();
    expect(await emFila(noTitulo(titulo), cancelar, anexar)).toEqual(['200', '422 titulo_cancelado']);
    expect(await vinculosDe(titulo.tituloId)).toEqual([]);
  });
});

describe('desvincular', () => {
  it('o mesmo comprovante ao mesmo tempo → um 200, os outros 404', async () => {
    const { cena, titulo, por } = await comBaixa();
    const { tituloId } = titulo;
    const [a = '', b = ''] = await novosArquivos(cena, 2);
    for (const arquivoId of [a, b]) expect(resultado(await por(arquivoId))).toBe('201');
    const [deA, deB] = [await anexoDo(tituloId, a), await anexoDo(tituloId, b)];
    const tirarA = async (): Promise<Response> => tirar(cena, tituloId, { anexoId: deA });
    expect(await emFila(noTitulo(titulo), tirarA, tirarA)).toEqual(['200', '404 nao_encontrado']);
    const contagem = await soltas(6, async () => tirar(cena, tituloId, { anexoId: deB }));
    expect(contagem).toEqual({ '200': 1, '404 nao_encontrado': 5 });
    const acoes = (await auditoriasDosDocumentos(tituloId)).map(({ acao }) => acao);
    expect(acoes.filter((acao) => acao === 'titulo.desvincular_anexo')).toHaveLength(2);
  });
});

describe('duas baixas com o mesmo arquivo em parcelas diferentes', () => {
  // A segunda manda a versão que leu, ou já a que a primeira vai deixar: aí quem decide é o arquivo.
  it.each([
    ['a mesma versão', 0, '409 estado_alterado'],
    ['a versão seguinte', 1, '409 anexo_ja_vinculado'],
  ])('%s → uma paga, a outra não deixa nada', async (_caso, avanco, recusa) => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena, { total: '2000.00', parcelas: [PARCELA_T, PARCELA_T] });
    const comprovanteArquivoId = await comprovanteNa(cena);
    const baixar = async (indice: number, versao: number): Promise<Response> => {
      const corpo = { parcelaId: titulo.parcelas[indice], valorPago: '1000.00', comprovanteArquivoId };
      return pagar(cena, { titulo: { ...titulo, versao }, corpo });
    };
    const respostas = await emFila(
      naConta(cena),
      async () => baixar(0, titulo.versao),
      async () => baixar(1, titulo.versao + avanco),
    );
    expect(respostas).toEqual(['201', recusa]);
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
    expect(await saldoDe(cena.contaId)).toBe('9000.00');
    expect(await vinculosDe(titulo.tituloId)).toHaveLength(1);
  });
});
