// S5.6c (QA) · o caminho do evento: gravado com a ação ou não gravado, entregue pelo DespachanteDoOutbox
// real, repetido, em paralelo e em volume (D66; A42a, A42c, A42d, A42e).
import type { Response } from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { MAXIMO_DE_TENTATIVAS } from '../../../infra/outbox/outbox.repository.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { lancar, regraNa } from '../../titulos/__tests__/apoio-de-alcada.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { SolicitacoesRepository } from '../repositories/solicitacoes.repository.js';
import {
  entregarDaSolicitacao,
  EVENTOS_DA_SOLICITACAO,
  eventosPara,
  recebidasPor,
} from './apoio-de-avisos.js';
import { aprovar, type EmDecisao, mudarVencimento, ok, retratoDo } from './apoio-de-decisoes.js';
import { type Item, lote, loteOk, reaplicar, variosPendentes } from './apoio-de-lote.js';
import {
  caixas,
  despachante,
  drenar,
  type Elenco,
  elenco,
  esvaziarOutbox,
  pendenteDe,
} from './apoio-do-elenco.js';

beforeEach(esvaziarOutbox);
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const eventosDe = async (e: Elenco): Promise<number> =>
  (await eventosPara(e.empresa, EVENTOS_DA_SOLICITACAO)).length;
const titulosDe = async (e: Elenco): Promise<number> =>
  (await dono.query('select 1 from titulos where organizacao_id = $1', [e.empresa])).rowCount ?? 0;

/** Onde a gravação falha, com o comando já executado. */
const FALHAS: readonly (readonly [string, () => unknown])[] = [
  [
    'na conferência, depois da solicitação e do evento',
    () =>
      vi.spyOn(SolicitacoesRepository.prototype, 'conferirCoerencia').mockRejectedValue(new Error('teste')),
  ],
  [
    'ao publicar, com o evento já inserido',
    () => {
      const publicar = async (...[tx, evento]: Parameters<OutboxPublisher['publicar']>): Promise<void> => {
        await new OutboxPublisher().publicarLote(tx, [evento]);
        throw new Error('teste');
      };
      return vi.spyOn(OutboxPublisher.prototype, 'publicar').mockImplementation(publicar);
    },
  ],
];

/** As ações que abrem ou movem a solicitação. */
const ACOES: readonly (readonly [string, (e: Elenco, p: EmDecisao) => Promise<Response>])[] = [
  ['criar', async (e) => lancar(e.m, '9500.00')],
  ['editar', async (e, p) => mudarVencimento(e.m, { t: p.t, por: e.eva })],
  ['aprovar', async (e, p) => aprovar(e.m, p.id, e.ana)],
  ['aprovar em lote', async (e, p) => lote(e.m, e.ana, [p])],
  ['reaplicar', async (e, p) => reaplicar(e.m, p, { por: e.eva })],
];

describe('O evento sai com a ação, ou não sai', () => {
  it.each(FALHAS)('falha %s → 500; nem evento, nem título ou solicitação mudados', async (_onde, falhar) => {
    const e = await elenco([[['ana']], [['davi']]]);
    const p = await pendenteDe(e);
    const antes = [await retratoDo(p.t.id), await eventosDe(e), await titulosDe(e)];
    for (const [acao, agir] of ACOES) {
      falhar();
      expect((await agir(e, p)).status, acao).toBe(500);
      vi.restoreAllMocks();
      expect([await retratoDo(p.t.id), await eventosDe(e), await titulosDe(e)], acao).toEqual(antes);
    }
  });

  it('recusada (409, 403) não publica; aceita publica um evento por solicitação movida', async () => {
    const e = await elenco([[['ana']], [['davi']]]);
    const p = await pendenteDe(e);
    statusDe(await aprovar(e.m, p.id, e.bia), 403);
    statusDe(await reaplicar(e.m, p, { por: e.eva, versao: 9 }), 409);
    expect(await eventosDe(e)).toBe(1);
    await ok(aprovar(e.m, p.id, e.ana));
    const eventos = await eventosPara(e.empresa, EVENTOS_DA_SOLICITACAO);
    expect(eventos.map((v) => [v.tipo, v.agregadoId, v.payload])).toMatchObject([
      ['aprovacao.aberta', p.id, { motivo: 'criacao', autorId: e.caio.usuarioId }],
      ['aprovacao.status_alterado', p.id, { acao: 'avancar_nivel' }],
    ]);
  });
});

/** Uma vez para cada pessoa, com tudo o que os três tipos têm a dizer. */
const UMA_VEZ = {
  ana: ['PEND 1.n1', 'PEND 2.n1'],
  eva: ['SEM 1.n2', 'SEM 2.n2'],
  fabio: ['SEM 1.n2', 'REAP 2', 'SEM 2.n2'],
};
const ordenadas = (lidas: Readonly<Record<string, readonly string[]>>): unknown =>
  Object.fromEntries(Object.entries(lidas).map(([nome, avisos]) => [nome, [...avisos].sort()]));

describe('Repetição e paralelo', () => {
  it('A42a: cinco rodadas de quatro entregas simultâneas dos mesmos eventos → cada aviso uma vez', async () => {
    for (let rodada = 0; rodada < 5; rodada += 1) {
      const e = await elenco([[['ana']], [['caio']]]);
      const p = await pendenteDe(e);
      await entregarDaSolicitacao(e.empresa);
      statusDe(await reaplicar(e.m, p, { por: e.eva }), 200);

      await Promise.all(Array.from({ length: 4 }, async () => entregarDaSolicitacao(e.empresa)));

      expect(ordenadas(await caixas(e))).toEqual(ordenadas(UMA_VEZ));
    }
  }, 60_000);

  it('três despachantes ao mesmo tempo sobre 25 títulos → tudo entregue, sem repetir', async () => {
    const e = await elenco([[['ana', 'bia']], [['caio']]]);
    await variosPendentes(e.m, 25);

    const drenagens = await Promise.all([1, 2, 3].map(async () => drenar(despachante().despachante)));

    expect(drenagens.reduce((soma, d) => soma + d.falhas, 0)).toBe(0);
    const { ana, bia, davi, eva, fabio } = await caixas(e);
    expect([ana, bia, eva, fabio].map((avisos) => avisos?.length)).toEqual([25, 25, 25, 25]);
    expect(davi).toBeUndefined();
  }, 60_000);

  it('Ana aprova enquanto o worker entrega a abertura → Davi é avisado do N2 uma vez', async () => {
    const e = await elenco([[['ana', 'bia']], [['davi']]]);
    for (let rodada = 0; rodada < 6; rodada += 1) {
      const { id } = await pendenteDe(e, (9000 + rodada).toFixed(2));
      const { despachante: d } = despachante();
      const [decisao, drenagem] = await Promise.all([aprovar(e.m, id, e.ana), drenar(d)]);
      statusDe(decisao, 200);
      expect(drenagem.falhas).toBe(0);
      await drenar(d);
    }
    const { ana = [], bia = [], davi } = await caixas(e);
    expect(davi).toEqual(Array(6).fill('PEND 1.n2'));
    // O n1 só sai se a entrega leu a solicitação antes da decisão; e aí para os dois.
    expect(ana).toEqual(bia);
  });
});

describe('A42c: evento que não é da empresa dele', () => {
  it('sai da fila na 1ª tentativa, com alerta e sem aviso; os outros do lote são entregues', async () => {
    const [x, y] = [await elenco([[['ana']]]), await elenco([[['ana']], [['caio']]])];
    const daY = await pendenteDe(y);
    await esvaziarOutbox();
    for (const empresa of [x.empresa, null]) {
      await dono.query(
        `insert into eventos_outbox (organizacao_id, tipo, agregado_tipo, agregado_id, payload)
         values ($1, 'aprovacao.aberta', 'aprovacao', $2, $3)`,
        [empresa, daY.id, JSON.stringify({ motivo: 'criacao', autorId: null })],
      );
    }
    await pendenteDe(x);
    const { despachante: d, rastreador } = despachante();

    const { falhas } = await drenar(d);

    expect(falhas).toBe(2);
    expect(await caixas(y)).toEqual({});
    expect(await caixas(x)).toEqual({ ana: ['PEND 1.n1'] });
    expect(rastreador.alertas.map(({ mensagem }) => mensagem)).toEqual(
      Array(2).fill('evento do outbox desistido'),
    );
    const { rows } = await dono.query(
      `select tentativas, ultimo_erro, processado_em is null as parado from eventos_outbox
        where agregado_id = $1 and ultimo_erro is not null order by id`,
      [daY.id],
    );
    const parado = { tentativas: MAXIMO_DE_TENTATIVAS, parado: true };
    expect(rows).toEqual([
      { ...parado, ultimo_erro: 'permanente:SolicitacaoForaDaEmpresa' },
      { ...parado, ultimo_erro: 'permanente:EventoSemEmpresa' },
    ]);
  });
});

describe('Volume', () => {
  it('A42d: lote de 50 que chega ao N2 → 100 avisos, um por título e pessoa, em lotes do despachante', async () => {
    const e = await elenco([[['ana']], [['davi', 'fabio']]]);
    const ps = await variosPendentes(e.m, 50);
    const { despachante: d } = despachante();
    expect((await drenar(d)).falhas).toBe(0);
    await loteOk(e.m, e.ana, ...ps.map((p): Item => [p]));

    const { falhas, lotesMs } = await drenar(d);

    expect(falhas).toBe(0);
    expect(lotesMs.length).toBeGreaterThanOrEqual(3);
    for (const { usuarioId } of [e.davi, e.fabio]) {
      const recebidas = await recebidasPor([usuarioId]);
      expect(recebidas.map(({ tipo }) => tipo)).toEqual(Array(50).fill('aprovacao_pendente'));
      expect(new Set(recebidas.map(({ titulo, dados }) => titulo + JSON.stringify(dados))).size).toBe(50);
    }
    const { ana, eva } = await caixas(e);
    expect([ana?.length, eva]).toEqual([50, undefined]);
  }, 60_000);

  it('A42e: 20 avançam, 20 abrem e 10 contam 1 de 2 → os 20 do N2 avisam a Davi, e os 20 aprovados, o criador', async () => {
    const e = await elenco([[['ana']]]);
    const [ana, bia, davi] = [e.ana.usuarioId, e.bia.usuarioId, e.davi.usuarioId];
    const faixas = [
      ['20000.00', [porPessoas(1, 1, [ana]), porPessoas(2, 1, [davi])]],
      ['30000.00', [porPessoas(1, 1, [ana])]],
      ['40000.00', [porPessoas(1, 2, [ana, bia])]],
    ] as const;
    for (const [i, [valorMinimo, niveis]] of faixas.entries()) {
      const valorMaximo = `${String(i + 2)}9999.99`;
      await regraNa(e.m, { nome: valorMinimo, valorMinimo, valorMaximo, niveis });
    }
    await dono.query('update regras_aprovacao set ativo = false where id = $1', [e.m.regra.id]);
    const ps = [
      ...(await variosPendentes(e.m, 20, 20_000)),
      ...(await variosPendentes(e.m, 20, 30_000)),
      ...(await variosPendentes({ ...e.m, app: novaApp() }, 10, 40_000)),
    ];
    const { despachante: d } = despachante();
    await drenar(d);
    const antes = await caixas(e);
    expect([antes.ana?.length, antes.bia?.length, antes.davi]).toEqual([50, 10, undefined]);

    await loteOk(e.m, e.ana, ...ps.map((p): Item => [p]));
    expect((await drenar(d)).falhas).toBe(0);

    const [davi20, caio] = [Array(20).fill('PEND 1.n2'), Array(20).fill('APROV 1')];
    expect(await caixas(e)).toEqual({ ...antes, davi: davi20, caio });
  }, 60_000);
});
