// S6.4g3 · D79 d: o `cadastroAlterado` da lista (GET /titulos) e da agenda (GET /parcelas) é o do detalhe,
// título a título, sem consulta a mais por linha.
import pg from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { marcaDo } from '../../../infra/db/__tests__/cena-de-dados-de-pagamento.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import {
  aprovado,
  comFornecedor,
  forcar,
  lancar,
  type Mesa,
  novaMesa,
  solicitacaoDo,
  tituloAgora,
  trocarPix,
} from '../../baixas/__tests__/apoio-do-cadastro-alterado.js';
import { rejeitar } from '../../baixas/__tests__/apoio-do-pedido-de-excesso.js';
import { postarEm } from '../../baixas/__tests__/apoio-do-teto.js';
import { novoTitulo, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { ParcelaDaAgendaSchema, ResumoDoTituloSchema } from '../openapi/titulos.respostas.js';
import { ParcelaResposta, patchAgendamento } from './apoio-de-agendamento.js';
import { statusDe } from './apoio-de-corridas.js';

/** Um app no arquivo todo; dois logins por empresa. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Estrito também no título da parcela: campo cru do banco (versão, `dadosDePagamentoMudaram`) reprova. */
const ParcelaEstrita = ParcelaDaAgendaSchema.extend({
  titulo: ParcelaDaAgendaSchema.shape.titulo.strict(),
}).strict();
const Meta = z.object({ proximoCursor: z.string().nullable() }).strict();
const ListaDeTitulos = z.object({ dados: z.array(ResumoDoTituloSchema.strict()), meta: Meta }).strict();
const ListaDeParcelas = z.object({ dados: z.array(ParcelaEstrita), meta: Meta }).strict();
type Resumo = z.infer<typeof ResumoDoTituloSchema>;
type NaAgenda = z.infer<typeof ParcelaEstrita>;

const ler = async (mesa: Mesa, caminho: string): Promise<unknown> =>
  statusDe(
    await request(app)
      .get(`/api/v1/${caminho}`)
      .set('Cookie', `sid=${mesa.sessao.sid}`)
      .set('X-CSRF-Token', mesa.sessao.csrf),
    200,
  ).body;

interface Pagina<T> {
  readonly dados: T[];
  readonly meta: z.infer<typeof Meta>;
}

/** Todas as páginas, de `limite` em `limite`. */
async function ateOFim<T>(ler: (cursor: string) => Promise<Pagina<T>>): Promise<T[]> {
  const itens: T[] = [];
  let cursor: string | null = '';
  while (cursor !== null) {
    const pagina: Pagina<T> = await ler(cursor === '' ? '' : `&cursor=${encodeURIComponent(cursor)}`);
    itens.push(...pagina.dados);
    cursor = pagina.meta.proximoCursor;
  }
  return itens;
}

const listaDe = async (mesa: Mesa, limite = 100): Promise<Resumo[]> =>
  ateOFim(async (cursor) =>
    ListaDeTitulos.parse(await ler(mesa, `titulos?situacao=todos&limite=${String(limite)}${cursor}`)),
  );

const agendaDe = async (mesa: Mesa, limite = 100): Promise<NaAgenda[]> =>
  ateOFim(async (cursor) =>
    ListaDeParcelas.parse(await ler(mesa, `parcelas?situacao=todas&limite=${String(limite)}${cursor}`)),
  );

type Avisos = Readonly<Record<string, boolean>>;

/** O aviso de cada título, exigindo o mesmo na lista, em toda parcela da agenda e no detalhe. */
async function avisosNa(mesa: Mesa, limite?: number): Promise<Avisos> {
  const [lista, agenda] = [await listaDe(mesa, limite), await agendaDe(mesa, limite)];
  const doDetalhe: Record<string, boolean> = {};
  const parcelasDoDetalhe: string[] = [];
  for (const { id } of lista) {
    const detalhe = await tituloAgora(mesa, id);
    doDetalhe[id] = detalhe.cadastroAlterado;
    parcelasDoDetalhe.push(...detalhe.parcelas.map((p) => p.id));
  }
  expect(Object.fromEntries(lista.map((t) => [t.id, t.cadastroAlterado]))).toEqual(doDetalhe);
  expect(agenda.map((p) => p.id).sort()).toEqual(parcelasDoDetalhe.sort());
  for (const { titulo } of agenda) {
    expect([titulo.id, titulo.cadastroAlterado]).toEqual([titulo.id, doDetalhe[titulo.id]]);
  }
  return doDetalhe;
}

describe('D79 d: lista, agenda e detalhe dizem o mesmo', () => {
  it('só avisa o título a pagar, aberto e aprovado; a parcela liquidada segue o título', async () => {
    const mesa = await novaMesa(app);
    const outra = await comFornecedor(mesa);
    // Primeiro: dois iguais em aberto seriam recusados por duplicidade.
    const cancelado = await aprovado(mesa);
    const corpo = { versao: cancelado.versao, justificativa: 'Fornecedor refez a cobrança' };
    const caminho = `/titulos/${cancelado.tituloId}/cancelar`;
    statusDe(await postarEm(mesa, mesa.sessao, { caminho, corpo }), 200);
    const aberto = await aprovado(mesa);
    await pagarOk(mesa, aberto, { valorPago: '3000.00' });
    const outroAberto = await novoTitulo(mesa);
    const deOutra = await aprovado(outra);
    const nunca = await lancar(mesa, 110_000n);
    const aguardando = await lancar(mesa, 700_000n);
    const rejeitado = await lancar(mesa, 800_000n);
    statusDe(await rejeitar(mesa, { id: await solicitacaoDo(rejeitado.id), por: mesa.por }), 200);
    const liquidado = await novoTitulo(mesa);
    await pagarOk(mesa, liquidado, { valorPago: '1000.00' });
    // Os gatilhos não deixam nascer estes estados; sem eles, os filtros não seriam exercidos.
    const aReceber = await novoTitulo(mesa, { tipo: 'receber', aprovado: false });
    await forcar(aReceber.tituloId, 'aprovado_em = now()', ['titulos_aprovacao']);
    const gatilhos = ['titulos_proteger', 'titulos_dados_de_pagamento'];
    await forcar(cancelado.tituloId, 'pessoa_versao_aprovada = null', gatilhos);

    await trocarPix(mesa);

    // O banco reconhece a mudança nos três: quem cala é o tipo ou o status do título.
    for (const { tituloId } of [liquidado, aReceber, cancelado]) {
      expect(await marcaDo(tituloId)).toMatchObject({ avisa: true });
    }
    const esperados = {
      [aberto.tituloId]: true,
      [outroAberto.tituloId]: true,
      [deOutra.tituloId]: false,
      [nunca.id]: false,
      [aguardando.id]: false,
      [rejeitado.id]: false,
      [liquidado.tituloId]: false,
      [aReceber.tituloId]: false,
      [cancelado.tituloId]: false,
    };
    expect(await avisosNa(mesa)).toEqual(esperados);
    // De dois em dois, o cursor atravessa títulos da mesma pessoa e de pessoas diferentes.
    expect(await avisosNa(mesa, 2)).toEqual(esperados);

    const doAberto = (await agendaDe(mesa)).filter((p) => p.titulo.id === aberto.tituloId);
    expect(doAberto.map((p) => [p.status, p.titulo.cadastroAlterado]).sort()).toEqual([
      ['aberta', true],
      ['liquidada', true],
    ]);
  });

  it('a troca só muda o aviso: mesma lista e mesmos totais; o agendamento também avisa', async () => {
    const mesa = await novaMesa(app);
    const { parcelas } = await aprovado(mesa);
    await aprovado(await comFornecedor(mesa));
    const totais = await ler(mesa, 'titulos/totais?situacao=todos');
    const [lista, agenda] = [await listaDe(mesa), await agendaDe(mesa)];
    await trocarPix(mesa);

    const daMesa = (pessoa: { readonly id: string }): boolean => pessoa.id === mesa.pessoaId;
    expect(await listaDe(mesa)).toEqual(lista.map((t) => ({ ...t, cadastroAlterado: daMesa(t.pessoa) })));
    expect(await agendaDe(mesa)).toEqual(
      agenda.map((p) => ({ ...p, titulo: { ...p.titulo, cadastroAlterado: daMesa(p.titulo.pessoa) } })),
    );
    expect(await ler(mesa, 'titulos/totais?situacao=todos')).toEqual(totais);

    const pedido = { id: parcelas[0] ?? '', corpo: { versao: 1, contaPrevistaId: null } };
    const agendada = statusDe(await patchAgendamento(app, mesa.sessao, pedido), 200);
    expect(ParcelaResposta.parse(agendada.body).dados.titulo.cadastroAlterado).toBe(true);
  });

  it('empresas isoladas: a troca numa não avisa na outra, e cada uma só vê os seus', async () => {
    const [a, b] = [await novaMesa(app), await novaMesa(app)];
    const [deA, deB] = [await aprovado(a), await aprovado(b)];
    await trocarPix(b);
    expect(await avisosNa(a)).toEqual({ [deA.tituloId]: false });
    expect(await avisosNa(b)).toEqual({ [deB.tituloId]: true });
  });
});

describe('sem consulta a mais por linha', () => {
  /** Quantas consultas esta leitura faz: o Prisma passa pelo mesmo cliente do `pg`. */
  async function consultasDe(leitura: () => Promise<readonly unknown[]>): Promise<readonly [number, number]> {
    const espia = vi.spyOn(pg.Client.prototype, 'query');
    try {
      const linhas = await leitura();
      return [linhas.length, espia.mock.calls.length];
    } finally {
      espia.mockRestore();
    }
  }

  it('um título ou seis, de três pessoas: o mesmo número de consultas', async () => {
    const mesa = await novaMesa(app);
    await novoTitulo(mesa);
    const lista = async (): Promise<Resumo[]> => listaDe(mesa);
    const agenda = async (): Promise<NaAgenda[]> => agendaDe(mesa);
    await lista();
    const [umTitulo, umaParcela] = [await consultasDe(lista), await consultasDe(agenda)];
    expect([umTitulo[0], umaParcela[0]]).toEqual([1, 1]);
    // Zero seria o espião no cliente errado.
    expect(Math.min(umTitulo[1], umaParcela[1])).toBeGreaterThan(0);

    await novoTitulo(mesa);
    for (const dona of [await comFornecedor(mesa), await comFornecedor(mesa)]) {
      await novoTitulo(dona);
      await novoTitulo(dona);
    }
    await trocarPix(mesa);
    expect(await consultasDe(lista)).toEqual([6, umTitulo[1]]);
    expect(await consultasDe(agenda)).toEqual([6, umaParcela[1]]);
  });
});
