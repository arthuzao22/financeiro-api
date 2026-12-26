// S6.6b (QA) · o lote contra as outras transações que mexem nos mesmos títulos: edição, cancelamento, pedido e
// decisão de excesso, aprovação em lote, mudança de regra e retirada do módulo, nos dois sentidos. Sem impasse
// (40P01) nem 5xx, e a segunda decide pelo que a primeira confirmou. As esperas são por trava.
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ultimaSolicitacao } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools, esperarQuemEspera } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { postar } from '../../assinaturas/__tests__/cenario-de-assinaturas.js';
import { criarPlano, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { criarAdmin, entrarComoAdmin } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import {
  type Comando,
  comPausa,
  NA_ABERTURA,
  quemEspera,
  statusDe,
} from '../../titulos/__tests__/apoio-de-corridas.js';
import { manual, parcela } from '../../titulos/__tests__/apoio-de-edicao.js';
import { criar, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  cenaDeCorrida,
  type CenaDeCorrida,
  falhas,
  incoerentes,
  pedirPor,
  resultado,
  statusDo,
  TETO,
  trocar,
  umTitulo,
} from './apoio-de-corridas-do-excesso.js';
import { loteNaCena, pagando } from './apoio-do-lote.js';
import { recusadosEm, recusaDe } from './apoio-do-nucleo.js';
import { aprovar, emVigor, rejeitar } from './apoio-do-pedido-de-excesso.js';
import { EM_DIA, pedirTeto, postarEm } from './apoio-do-teto.js';
import { movimentacoesNa, type TituloDaCena } from './cenario-da-rota-de-baixas.js';

const app = novaApp();
/** A das corridas que não mexem na regra nem no módulo. */
let cena: CenaDeCorrida;

beforeAll(async () => {
  cena = await cenaDeCorrida(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const naConta = ({ contaId }: CenaDeCorrida): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];
const nosTitulos = (...titulos: readonly TituloDaCena[]): Comando => [
  'select 1 from titulos where id = any($1::uuid[]) order by id for update',
  [titulos.map(({ tituloId }) => tituloId)],
];
const NA_AUDITORIA: Comando = ['lock table auditoria_logs in share mode'];

const PASSOU = 'passou';

type Itens = readonly (readonly [TituloDaCena, bigint])[];

/** Todos com os mesmos encargos. */
const todosCom = (encargos: bigint, titulos: readonly TituloDaCena[]): Itens =>
  titulos.map((titulo) => [titulo, encargos]);

const naVersaoSeguinte = (titulo: TituloDaCena): TituloDaCena => ({ ...titulo, versao: titulo.versao + 1 });

/** Quita a 1ª parcela (R$ 1.000,00) de cada um com estes encargos: `passou`, ou o código de cada recusado. */
async function lote(daVez: CenaDeCorrida, itens: Itens): Promise<unknown> {
  const pagamentos = itens.map(([titulo, multa]) => pagando(titulo, 0, [100_000n, { multa }]));
  const erro = await recusaDe(loteNaCena(daVez, pagamentos));
  if (erro === null) return PASSOU;
  if (erro.codigo !== 'lote_recusado') return erro.codigo;
  return recusadosEm(erro).map(({ tituloId, codigo }) => [tituloId, codigo]);
}

/** `primeira` para na pausa, `segunda` entra na fila atrás dela; solta e espera as duas. */
async function emFila<A, B>(
  pausa: Comando,
  primeira: () => Promise<A>,
  segunda: () => Promise<B>,
): Promise<[A, B]> {
  return comPausa([pausa], async ({ pid, soltar }) => {
    const naFrente = primeira();
    const pidDaPrimeira = await quemEspera(pid);
    const atras = segunda();
    await esperarQuemEspera(pidDaPrimeira);
    await soltar();
    return Promise.all([naFrente, atras]);
  });
}

const cancelar = async (daVez: CenaDeCorrida, { tituloId, versao }: TituloDaCena): Promise<Response> =>
  postarEm(daVez, daVez.bia.sessao, {
    caminho: `/titulos/${tituloId}/cancelar`,
    corpo: { versao, justificativa: 'Lançado em duplicidade' },
  });

const aprovarEmLote = async (daVez: CenaDeCorrida, ids: readonly string[]): Promise<Response> =>
  postarEm(daVez, daVez.ana.sessao, {
    caminho: '/aprovacoes/lote',
    corpo: { itens: ids.map((id) => ({ id, versao: 1 })) },
  });

const dois = async (daVez: CenaDeCorrida): Promise<[TituloDaCena, TituloDaCena]> => [
  await umTitulo(daVez),
  await umTitulo(daVez),
];

/** Quanto já foi pago nas parcelas do título e em que estado ele está. */
async function situacaoDo({ tituloId }: TituloDaCena): Promise<string> {
  const { rows } = await dono.query<{ situacao: string }>(
    `select t.status || ' ' || (select sum(p.valor_baixado) from parcelas p where p.titulo_id = t.id) as situacao
       from titulos t where t.id = $1`,
    [tituloId],
  );
  return rows[0]?.situacao ?? '';
}
const INTACTO = 'aberto 0.00';
const PAGO = 'liquidado 1000.00';
const ALTERADO = [409, 'estado_alterado'];

describe('lote × edição e cancelamento de um dos títulos', () => {
  const outras = [
    ['editar', trocar, INTACTO],
    ['cancelar', cancelar, 'cancelado 0.00'],
  ] as const;

  it.each(outras)('%s antes → o lote sai por versão, e o outro título não é pago', async (...caso) => {
    const [, mexer, situacao] = caso;
    const [t1, t2] = await dois(cena);
    const [outra, doLote] = await emFila(
      nosTitulos(t2),
      async () => mexer(cena, t2),
      async () =>
        lote(cena, [
          [t2, 0n],
          [t1, 0n],
        ]),
    );
    expect([resultado(outra), doLote]).toEqual([200, [[t2.tituloId, 'estado_alterado']]]);
    expect([await situacaoDo(t1), await situacaoDo(t2)]).toEqual([INTACTO, situacao]);
  });

  it.each(outras)('o lote antes de %s → paga os dois, e a outra leva 409', async (_nome, mexer) => {
    const [t1, t2] = await dois(cena);
    const [doLote, outra] = await emFila(
      naConta(cena),
      async () =>
        lote(cena, [
          [t2, 0n],
          [t1, 0n],
        ]),
      async () => mexer(cena, t2),
    );
    expect([doLote, resultado(outra)]).toEqual([PASSOU, ALTERADO]);
    expect([await situacaoDo(t1), await situacaoDo(t2)]).toEqual([PAGO, PAGO]);
  });
});

/** Sem aprovação e com a regra de R$ 5.000,00: 1000,00 + 4000,00 já a alcança. */
const ALCANCA = 400_000n;
const EXIGE = 'encargos_exigem_aprovacao';

describe('lote × pedir e decidir o excesso de um dos títulos', () => {
  it('pedir antes: o lote dentro do limite paga e encerra o pedido', async () => {
    const [t1, t2] = await dois(cena);
    const [pedido, doLote] = await emFila(
      NA_ABERTURA,
      async () => pedirPor(cena, t2, cena.ana),
      async () =>
        lote(cena, [
          [t1, 0n],
          [t2, ALCANCA - 1n],
        ]),
    );
    expect([resultado(pedido), doLote]).toEqual([201, PASSOU]);
    expect(await statusDo((await ultimaSolicitacao(t2.tituloId))?.id ?? '')).toBe('cancelada');
    expect(await incoerentes(cena)).toEqual([]);
  });

  it('o lote antes de pedir: o pedido leva 409, e nenhuma solicitação nasce', async () => {
    const [t1, t2] = await dois(cena);
    const [doLote, pedido] = await emFila(
      naConta(cena),
      async () =>
        lote(cena, [
          [t1, 0n],
          [t2, 0n],
        ]),
      async () => pedirPor(cena, t2, cena.ana),
    );
    expect([doLote, resultado(pedido)]).toEqual([PASSOU, ALTERADO]);
    expect(await ultimaSolicitacao(t2.tituloId)).toBeNull();
  });

  it.each([
    ['aprovar', aprovar, 'aprovada'],
    ['rejeitar', rejeitar, 'rejeitada'],
  ] as const)('%s antes → o lote usa o teto que ficou', async (_nome, decidir, status) => {
    const [t1, t2] = await dois(cena);
    const id = await pedirTeto(cena, t2, { teto: TETO });
    const [decisao, doLote] = await emFila(
      nosTitulos(t2),
      async () => decidir(cena, { id, por: cena.ana.sessao }),
      async () =>
        lote(cena, [
          [t1, 1n],
          [t2, TETO],
        ]),
    );
    const esperado = status === 'aprovada' ? PASSOU : [[t2.tituloId, EXIGE]];
    expect([resultado(decisao), doLote, await statusDo(id)]).toEqual([200, esperado, status]);
    expect(await situacaoDo(t1)).toBe(status === 'aprovada' ? PAGO : INTACTO);
  });

  it('o lote antes de aprovar: acima do limite da hora, recusa tudo, e a decisão vale depois', async () => {
    const [t1, t2] = await dois(cena);
    const id = await pedirTeto(cena, t2, { teto: TETO });
    const itens = [
      [t1, 1n],
      [t2, TETO],
    ] as const;
    const [doLote, decisao] = await emFila(
      naConta(cena),
      async () => lote(cena, itens),
      async () => aprovar(cena, { id, por: cena.ana.sessao }),
    );
    expect([doLote, resultado(decisao)]).toEqual([[[t2.tituloId, EXIGE]], 200]);
    expect(await situacaoDo(t1)).toBe(INTACTO);
    expect(await lote(cena, itens)).toBe(PASSOU);
  });
});

describe('lote × aprovação em lote dos mesmos títulos', () => {
  async function comPedidos(): Promise<{ titulos: [TituloDaCena, TituloDaCena]; ids: [string, string] }> {
    const titulos = await dois(cena);
    const ids: [string, string] = [
      await pedirTeto(cena, titulos[0], { teto: TETO }),
      await pedirTeto(cena, titulos[1], { teto: TETO }),
    ];
    return { titulos, ids };
  }

  it('os excessos aprovados antes → o lote paga até os dois tetos', async () => {
    const { titulos, ids } = await comPedidos();
    const [aprovados, doLote] = await emFila(
      nosTitulos(...titulos),
      async () => aprovarEmLote(cena, ids),
      async () => lote(cena, todosCom(TETO, titulos.toReversed())),
    );
    expect([resultado(aprovados), doLote]).toEqual([200, PASSOU]);
  });

  it('o lote antes, dentro do limite → encerra os dois pedidos, e a aprovação é recusada nos dois', async () => {
    const { titulos, ids } = await comPedidos();
    const [doLote, aprovados] = await emFila(
      naConta(cena),
      async () => lote(cena, todosCom(1n, titulos)),
      async () => aprovarEmLote(cena, ids.toReversed()),
    );
    expect([doLote, resultado(aprovados)]).toEqual([PASSOU, [422, 'lote_recusado']]);
    expect([await statusDo(ids[0]), await statusDo(ids[1])]).toEqual(['cancelada', 'cancelada']);
  });

  /** Título de R$ 6.000,00 lançado pela rota, à espera da aprovação da regra de R$ 5.000,00. */
  async function aguardando(): Promise<{ titulo: TituloDaCena; id: string }> {
    const corpo = {
      ...{ tipo: 'pagar', pessoaId: cena.pessoaId, descricao: 'Compra', competencia: '2026-12' },
      contaPrevistaId: cena.contaId,
      parcelamento: manual(parcela('6000.00', EM_DIA)),
      rateio: { modo: 'valor', linhas: [{ categoriaId: cena.categoriaId, valor: '6000.00' }] },
    };
    const resposta = statusDe(
      await criar(app, cena.sessao, {
        ...corpo,
        confirmarDuplicidade: true,
        justificativa: 'Contratos diferentes',
      }),
      201,
    );
    const titulo = emVigor(tituloDe(resposta));
    return { titulo, id: (await ultimaSolicitacao(titulo.tituloId))?.id ?? '' };
  }
  const parcial = async (titulos: readonly TituloDaCena[]): Promise<unknown> => {
    const erro = await recusaDe(
      loteNaCena(
        cena,
        titulos.map((titulo) => pagando(titulo, 0, [100_000n])),
      ),
    );
    return erro === null ? PASSOU : recusadosEm(erro).map(({ codigo }) => codigo);
  };

  it('títulos aguardando aprovação: aprovar antes libera o lote na versão nova; o lote antes é recusado', async () => {
    const [a, b] = [await aguardando(), await aguardando()];
    const [velhos, novos] = [[b.titulo, a.titulo], [b.titulo, a.titulo].map(naVersaoSeguinte)];
    expect(await parcial(velhos)).toEqual(['aprovacao_pendente', 'aprovacao_pendente']);
    const [aprovados, velho] = await emFila(
      nosTitulos(a.titulo, b.titulo),
      async () => aprovarEmLote(cena, [a.id, b.id]),
      async () => parcial(velhos),
    );
    expect([resultado(aprovados), velho]).toEqual([200, ['estado_alterado', 'estado_alterado']]);
    expect(await parcial(novos)).toBe(PASSOU);

    const [c, d] = [await aguardando(), await aguardando()];
    const [outros, novo] = await emFila(
      nosTitulos(c.titulo, d.titulo),
      async () => aprovarEmLote(cena, [d.id, c.id]),
      async () => parcial([c.titulo, d.titulo].map(naVersaoSeguinte)),
    );
    expect([resultado(outros), novo]).toEqual([200, PASSOU]);
  });
});

describe('lote × mudança da regra', () => {
  const mudar = async (daVez: CenaDeCorrida, valorMinimo: string): Promise<Response> =>
    alterar(daVez, { id: daVez.regra.id, corpo: { versao: 1, valorMinimo } });

  it('a regra antes: os dois títulos usam o mínimo novo', async () => {
    const daVez = await cenaDeCorrida(app);
    const [t1, t2] = await dois(daVez);
    const itens = [
      [t1, 19_999n],
      [t2, 20_000n],
    ] as const;
    const [mudanca, doLote] = await emFila(
      NA_AUDITORIA,
      async () => mudar(daVez, '1200.00'),
      async () => lote(daVez, itens),
    );
    expect([resultado(mudanca), doLote]).toEqual([200, [[t2.tituloId, EXIGE]]]);
    expect(await movimentacoesNa(daVez.empresa)).toBe(0);
  });

  it('o lote antes: paga pelo mínimo antigo, e a regra espera por ele', async () => {
    const daVez = await cenaDeCorrida(app);
    const [t1, t2] = await dois(daVez);
    const [doLote, mudanca] = await emFila(
      NA_AUDITORIA,
      async () =>
        lote(daVez, [
          [t1, ALCANCA - 1n],
          [t2, ALCANCA - 1n],
        ]),
      async () => mudar(daVez, '1200.00'),
    );
    expect([doLote, resultado(mudanca)]).toEqual([PASSOU, 200]);
    const [t3, t4] = await dois(daVez);
    const depois = await lote(daVez, [
      [t3, 20_000n],
      [t4, 1n],
    ]);
    expect(depois).toEqual([[t3.tituloId, EXIGE]]);
  });
});

describe('lote × tirar o módulo de aprovações', () => {
  interface Retirada {
    readonly daVez: CenaDeCorrida;
    readonly planoId: string;
    readonly desligar: () => Promise<Response>;
  }
  async function retirada(): Promise<Retirada> {
    const daVez = await cenaDeCorrida(app);
    const admin = await entrarComoAdmin(app, (await criarAdmin()).email);
    const planoId = await criarPlano(['cobranca']);
    const pedido = { caminho: `/organizacoes/${daVez.empresa}/assinaturas`, corpo: { planoId } };
    return { daVez, planoId, desligar: async () => postar(app, admin, pedido) };
  }

  it('tirar antes: o lote relê os módulos e paga sem limite', async () => {
    const { daVez, planoId, desligar } = await retirada();
    const [t1, t2] = await dois(daVez);
    const [semModulo, doLote] = await emFila(
      ['select 1 from planos where id = $1 for update', [planoId]],
      desligar,
      async () =>
        lote(daVez, [
          [t1, ALCANCA],
          [t2, ALCANCA],
        ]),
    );
    expect([resultado(semModulo), doLote]).toEqual([200, PASSOU]);
  });

  it('o lote antes: ainda vale o limite, e tirar o módulo espera', async () => {
    const { daVez, desligar } = await retirada();
    const [t1, t2] = await dois(daVez);
    const noVinculo: Comando = [
      'select 1 from organizacao_usuarios where organizacao_id = $1 and usuario_id = $2 for update',
      [daVez.empresa, daVez.usuarioId],
    ];
    const [doLote, semModulo] = await emFila(
      noVinculo,
      async () =>
        lote(daVez, [
          [t1, ALCANCA],
          [t2, 0n],
        ]),
      desligar,
    );
    expect([doLote, resultado(semModulo)]).toEqual([[[t1.tituloId, EXIGE]], 200]);
    expect(await situacaoDo(t2)).toBe(INTACTO);
  });
});

/** Parcela paga duas vezes, e encargo que alcançou a regra sem teto aprovado que o cubra. */
async function pagasSemPoder({ empresa }: CenaDeCorrida): Promise<unknown[]> {
  const { rows } = await dono.query<{ parcela: string }>(
    `select a.parcela_id as parcela from movimentacao_alocacoes a
      where a.organizacao_id = $1
      group by a.parcela_id
     having count(*) > 1
         or (sum(a.multa + a.juros) >= 4000 and not exists (
               select 1 from solicitacoes_aprovacao s
                where s.parcela_id = a.parcela_id and s.status = 'aprovada'))`,
    [empresa],
  );
  return rows;
}

describe('tudo solto', () => {
  it('lotes cruzados, pedidos, decisões, edição, cancelamento e regra: sem impasse nem 5xx', async () => {
    const daVez = await cenaDeCorrida(app);
    const respostas: Response[] = [];
    const vistos: unknown[] = [];
    for (const rodada of [1, 2, 3, 4, 5, 6]) {
      const [t1, t2, t3, t4] = [...(await dois(daVez)), ...(await dois(daVez))] as const;
      const ids = [await pedirTeto(daVez, t1, { teto: TETO }), await pedirTeto(daVez, t2, { teto: TETO })];
      const lotes = Promise.all([
        lote(daVez, todosCom(1n, [t1, t2, t3])),
        lote(daVez, [[t4, 0n], ...todosCom(TETO, [t2, t1])]),
        lote(daVez, todosCom(0n, [t3, t4])),
      ]);
      const outras = Promise.all([
        aprovarEmLote(daVez, ids.toReversed()),
        trocar(daVez, t3),
        cancelar(daVez, t4),
        pedirPor(daVez, t1, daVez.bia),
        alterar(daVez, { id: daVez.regra.id, corpo: { versao: rodada, prioridade: rodada } }),
      ]);
      vistos.push(...(await lotes));
      respostas.push(...(await outras));
      expect(await incoerentes(daVez), `rodada ${String(rodada)}`).toEqual([]);
      expect(await pagasSemPoder(daVez), `rodada ${String(rodada)}`).toEqual([]);
    }
    expect(falhas(respostas)).toEqual([]);
    expect(vistos).toContain(PASSOU);
    expect(await movimentacoesNa(daVez.empresa)).toBe(vistos.filter((visto) => visto === PASSOU).length);
  });
});
