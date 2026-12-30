// S6.7 (QA) · corridas de POST /movimentacoes/:id/estornar pela rota, nas duas ordens, e o acesso perdido durante a
// espera. Nenhuma pode dar 5xx (impasse) nem tirar a conta do livro. As esperas são por trava.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { parcelaAcompanhaOLivro } from '../../../infra/db/__tests__/cenario-de-baixas.js';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, mudarStatusDaEmpresa, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { agir, alterar } from '../../contas-financeiras/__tests__/cenario-de-contas.js';
import { type Comando, comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar } from '../../titulos/__tests__/apoio-de-edicao.js';
import { baixarOk, baixarVarias, corpoDaMultipla } from './apoio-da-baixa-multipla.js';
import { novaMesa } from './apoio-do-cadastro-alterado.js';
import { comprovanteNa, comprovar, resultado } from './apoio-do-comprovante.js';
import { centavosEm, estornadaDe, incoerenciasNa, noBanco, pedirEstorno } from './apoio-do-estorno.js';
import { perderReserva } from './apoio-do-livro-gravado.js';
import { pagando } from './apoio-do-lote.js';
import { aprovar } from './apoio-do-pedido-de-excesso.js';
import { naVersaoAtual, pedirTeto, postarEm } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  gravadoNa,
  novaConta,
  novoTitulo,
  pagar,
  pagarOk,
  type TituloDaCena,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Para quem chega à conta, já com os títulos e as parcelas travados. */
const naConta = ({ contaId }: CenaDePagamento): Comando => [
  'select 1 from contas_financeiras where id = $1 for update',
  [contaId],
];
const noTitulo = ({ tituloId }: TituloDaCena): Comando => [
  'select 1 from titulos where id = $1 for update',
  [tituloId],
];

interface Paga extends CenaDePagamento {
  /** R$ 1.000,00, na versão que a baixa deixou. */
  readonly titulo: TituloDaCena;
  /** A baixa de R$ 400,00. */
  readonly id: string;
}

async function parcialNa<T extends CenaDePagamento>(cena: T): Promise<T & Paga> {
  const titulo = await novoTitulo(cena);
  const registrada = await pagarOk(cena, titulo, { valorPago: '400.00' });
  return { ...cena, titulo: depoisDe(titulo, registrada), id: registrada.baixa.id };
}
const novaPaga = async (): Promise<Paga> => parcialNa(await cenaDePagamento({}, app));

const estornar = async (cena: Paga): Promise<Response> => pedirEstorno(cena, { id: cena.id });

const cancelar = async (cena: Paga): Promise<Response> =>
  postarEm(cena, cena.sessao, {
    caminho: `/titulos/${cena.titulo.tituloId}/cancelar`,
    corpo: { versao: cena.titulo.versao, justificativa: 'Lançado em duplicidade' },
  });

const quitar = async (cena: Paga): Promise<Response> =>
  pagar(cena, { titulo: cena.titulo, corpo: { valorPago: '600.00' } });

/** O rival já manda a versão que o estorno vai deixar. */
const sabendo =
  (acao: (cena: Paga) => Promise<Response>) =>
  async (cena: Paga): Promise<Response> =>
    acao({ ...cena, titulo: { ...cena.titulo, versao: cena.titulo.versao + 1 } });

async function quitarNoLote(cena: Paga): Promise<Response> {
  const outro = await novoTitulo(cena);
  const itens = [pagando(outro, 0, [100_000n]), pagando(cena.titulo, 0, [60_000n])];
  return baixarVarias(cena, corpoDaMultipla(cena, itens));
}

const editarTexto = async ({ sessao, contaId, titulo }: Paga): Promise<Response> => {
  const corpo = { versao: titulo.versao, descricao: 'Aluguel corrigido', contaPrevistaId: contaId };
  return editar(app, sessao, { id: titulo.tituloId, corpo });
};

const comprovarA = async (cena: Paga): Promise<Response> => {
  const arquivoId = await comprovanteNa(cena);
  return comprovar(cena, cena.titulo.tituloId, { arquivoId, movimentacaoId: cena.id });
};

const renomear = async ({ sessao, contaId }: Paga): Promise<Response> =>
  alterar(app, sessao, contaId).send({ versao: 1, nome: `Conta ${contaId}` });

interface Rival {
  readonly acao: (cena: Paga) => Promise<Response>;
  /** Onde quem vai na frente para. */
  readonly pausa: 'titulo' | 'conta';
  /** O rival chega antes: [rival, estorno, saldo final, parcela]. */
  readonly antes: readonly [string, string, bigint, string];
  /** O rival chega depois do estorno: igual. */
  readonly depois: readonly [string, string, bigint, string];
}

const ALTERADO = '409 estado_alterado';
const VOLTOU = ['201', 1_000_000n, 'aberta 0'] as const;
const [OK, INTEIRA, ABERTA] = VOLTOU;
const RIVAIS: readonly (readonly [string, Rival])[] = [
  [
    'baixa simples',
    {
      acao: quitar,
      pausa: 'conta',
      antes: ['201', OK, 940_000n, 'parcial 60000'],
      depois: [ALTERADO, OK, INTEIRA, ABERTA],
    },
  ],
  [
    'baixa simples com a versão nova',
    {
      acao: sabendo(quitar),
      pausa: 'titulo',
      antes: [ALTERADO, OK, INTEIRA, ABERTA],
      depois: ['201', OK, 940_000n, 'parcial 60000'],
    },
  ],
  [
    'baixa múltipla com outro título',
    {
      acao: quitarNoLote,
      pausa: 'conta',
      antes: ['201', OK, 840_000n, 'parcial 60000'],
      depois: ['422 lote_recusado', OK, INTEIRA, ABERTA],
    },
  ],
  [
    'edição',
    {
      acao: editarTexto,
      pausa: 'titulo',
      antes: ['422 titulo_com_baixas', OK, INTEIRA, ABERTA],
      depois: [ALTERADO, OK, INTEIRA, ABERTA],
    },
  ],
  [
    'edição com a versão nova',
    {
      acao: sabendo(editarTexto),
      pausa: 'titulo',
      antes: [ALTERADO, OK, INTEIRA, ABERTA],
      depois: ['200', OK, INTEIRA, ABERTA],
    },
  ],
  [
    'cancelamento',
    {
      acao: cancelar,
      pausa: 'titulo',
      antes: ['422 titulo_com_baixas', OK, INTEIRA, ABERTA],
      depois: [ALTERADO, OK, INTEIRA, ABERTA],
    },
  ],
  [
    'cancelamento com a versão nova',
    {
      acao: sabendo(cancelar),
      pausa: 'titulo',
      antes: [ALTERADO, OK, INTEIRA, ABERTA],
      depois: ['200', OK, INTEIRA, 'cancelada 0'],
    },
  ],
  [
    'comprovante',
    {
      acao: comprovarA,
      pausa: 'titulo',
      antes: ['201', OK, INTEIRA, ABERTA],
      depois: ['201', OK, INTEIRA, ABERTA],
    },
  ],
  [
    'PATCH da conta',
    {
      acao: renomear,
      pausa: 'conta',
      antes: ['200', OK, INTEIRA, ABERTA],
      depois: ['200', OK, INTEIRA, ABERTA],
    },
  ],
];

async function retrato(cena: Paga, [rival, estorno]: readonly [Response, Response]): Promise<unknown> {
  const { parcelas } = await noBanco(cena.titulo.tituloId);
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  return [resultado(rival), resultado(estorno), await centavosEm(cena.contaId), parcelas.join()];
}

describe('estorno e outra escrita no mesmo título, nas duas ordens', () => {
  it.each(RIVAIS)('%s', async (_caso, { acao, pausa, antes, depois }) => {
    const base = await cenaDePagamento({}, app);
    const novaCena = async (): Promise<Paga> =>
      parcialNa({ ...base, contaId: await novaConta(base.empresa, '10000.00') });
    const trava = (cena: Paga): Comando => (pausa === 'conta' ? naConta(cena) : noTitulo(cena.titulo));

    const uma = await novaCena();
    const naFrente = await emOrdem(
      trava(uma),
      async () => acao(uma),
      async () => estornar(uma),
    );
    expect(await retrato(uma, naFrente)).toEqual(antes);

    const outra = await novaCena();
    const [estorno, rival] = await emOrdem(
      trava(outra),
      async () => estornar(outra),
      async () => acao(outra),
    );
    expect(await retrato(outra, [rival, estorno])).toEqual(depois);
  });

  it('decisão do excesso pendente: as duas passam, e o teto vale nos dois casos', async () => {
    const mesa = await novaMesa(app);
    for (const decideAntes of [true, false]) {
      const cena = await parcialNa(mesa);
      const pedido = await pedirTeto(mesa, cena.titulo, { teto: 6_000n });
      const decidir = async (): Promise<Response> => aprovar(mesa, { id: pedido, por: mesa.por });
      const doEstorno = async (): Promise<Response> => estornar(cena);
      const ordem = decideAntes ? ([decidir, doEstorno] as const) : ([doEstorno, decidir] as const);
      const respostas = await emOrdem(noTitulo(cena.titulo), ...ordem);
      expect(respostas.map(resultado)).toEqual(decideAntes ? ['200', '201'] : ['201', '200']);
      const comExcesso = { valorPago: '1060.00', juros: '60.00' };
      await pagarOk(mesa, await naVersaoAtual(cena.titulo), comExcesso);
    }
    expect(await incoerenciasNa(mesa.empresa)).toEqual([]);
  });

  it('desativar a conta zerada: quem chega depois é recusado', async () => {
    const base = await cenaDePagamento({}, app);
    const zerada = async (): Promise<Paga> =>
      parcialNa({ ...base, contaId: await novaConta(base.empresa, '400.00') });
    const desativar = async ({ sessao, contaId: id }: Paga): Promise<Response> =>
      agir(app, sessao, { id, acao: 'desativar', versao: 1 });
    const [a, b] = [await zerada(), await zerada()];
    const contaAntes = await emOrdem(
      naConta(a),
      async () => desativar(a),
      async () => estornar(a),
    );
    expect(contaAntes.map(resultado)).toEqual(['200', '422 conta_inativa']);
    expect(await centavosEm(a.contaId)).toBe(0n);
    const estornoAntes = await emOrdem(
      naConta(b),
      async () => estornar(b),
      async () => desativar(b),
    );
    expect(estornoAntes.map(({ status }) => status)).toEqual([201, 422]);
    expect(await centavosEm(b.contaId)).toBe(40_000n);
    expect(await incoerenciasNa(base.empresa)).toEqual([]);
  });
});

describe('movimentações com títulos em comum', () => {
  interface Trio extends CenaDePagamento {
    readonly titulos: readonly TituloDaCena[];
    /** Cada uma paga dois dos três títulos, em círculo, e os cita em ordens diferentes. */
    readonly ids: readonly string[];
  }

  async function trioNa(base: CenaDePagamento): Promise<Trio> {
    const cena = { ...base, contaId: await novaConta(base.empresa, '10000.00') };
    const titulos = [await novoTitulo(cena), await novoTitulo(cena), await novoTitulo(cena)];
    const ids: string[] = [];
    for (const [um, dois] of [
      [0, 1],
      [2, 1],
      [2, 0],
    ] as const) {
      const pares = await Promise.all(titulos.map(naVersaoAtual));
      const itens = [um, dois].flatMap((i) => pares.slice(i, i + 1).map((t) => pagando(t, 0, [30_000n])));
      ids.push((await baixarOk(cena, itens)).baixa.id);
    }
    return { ...cena, titulos, ids };
  }

  it('em fila, nas duas ordens → as duas passam, e sobra só a terceira', async () => {
    const base = await cenaDePagamento({}, app);
    for (const [um, dois] of [
      [0, 1],
      [1, 0],
    ] as const) {
      const trio = await trioNa(base);
      const doEstorno = (i: number) => async (): Promise<Response> =>
        pedirEstorno(trio, { id: trio.ids[i] ?? '' });
      const respostas = await emOrdem(naConta(trio), doEstorno(um), doEstorno(dois));
      for (const resposta of respostas) expect(estornadaDe(resposta).titulos).toHaveLength(2);
      expect(await centavosEm(trio.contaId)).toBe(940_000n);
      const parcelas = await Promise.all(trio.titulos.map(async (t) => (await noBanco(t.tituloId)).parcelas));
      expect(parcelas.flat()).toEqual(['parcial 30000', 'aberta 0', 'parcial 30000']);
    }
    expect(await incoerenciasNa(base.empresa)).toEqual([]);
  });

  it('soltas, com baixas no meio → nenhum impasse, e a conta fecha', async () => {
    const base = await cenaDePagamento({}, app);
    for (let rodada = 0; rodada < 3; rodada += 1) {
      const trio = await trioNa(base);
      const lidos = await Promise.all(trio.titulos.map(naVersaoAtual));
      const itens = lidos.toReversed().map((titulo) => pagando(titulo, 0, [1_000n]));
      const [doLote, ...estornos] = await Promise.all([
        baixarVarias(trio, corpoDaMultipla(trio, itens)),
        ...trio.ids.map(async (id) => pedirEstorno(trio, { id })),
      ]);
      expect(estornos.map(resultado)).toEqual(['201', '201', '201']);
      expect(['201', '422 lote_recusado']).toContain(resultado(doLote));
      expect(await centavosEm(trio.contaId)).toBe(doLote.status === 201 ? 997_000n : 1_000_000n);
    }
    expect(await incoerenciasNa(base.empresa)).toEqual([]);
  });

  it('tudo solto no mesmo título → nenhum 5xx, um estorno só, e tudo coerente', async () => {
    const base = await cenaDePagamento({}, app);
    for (let rodada = 0; rodada < 3; rodada += 1) {
      const cena = await parcialNa(base);
      const respostas = await Promise.all(
        [estornar, quitar, editarTexto, cancelar, comprovarA, estornar].map(async (acao) => acao(cena)),
      );
      const vistos = respostas.map(resultado);
      expect(vistos.filter((visto) => /^(5|429)/.test(visto))).toEqual([]);
      expect([vistos[0], vistos[5]].sort()).toEqual(['201', '409 estorno_existente']);
    }
    expect(await incoerenciasNa(base.empresa)).toEqual([]);
  });
});

describe('quem estorna perde o acesso enquanto espera', () => {
  type Perda = (empresa: string) => Promise<unknown>;
  const noVinculo =
    (mudanca: string): Perda =>
    async (empresa) =>
      dono.query(`update organizacao_usuarios set ${mudanca} where organizacao_id = $1`, [empresa]);
  const PERDAS: readonly (readonly [string, Perda])[] = [
    ['baixas.estornar negada', noVinculo(`permissoes_negadas = '{baixas.estornar}'`)],
    ['titulos.ver negada', noVinculo(`permissoes_negadas = '{titulos.ver}'`)],
    ['vínculo suspenso', noVinculo(`status = 'suspenso'`)],
    ['empresa suspensa', async (empresa) => mudarStatusDaEmpresa(empresa, 'suspensa')],
  ];

  /** O estorno para na trava, a perda é confirmada e só então a trava é solta. */
  const perdendo = async (
    cena: Paga,
    { trava, perda }: { readonly trava: Comando; readonly perda: Perda },
    chave = novaChave('estorno'),
  ): Promise<string> => {
    const antes = await gravadoNa(cena);
    const resposta = await comPausa([trava], async ({ pid, soltar }) => {
      const pedido = pedirEstorno(cena, { id: cena.id }, { chave });
      await quemEspera(pid);
      await perda(cena.empresa);
      await soltar();
      return pedido;
    });
    expect(await gravadoNa(cena)).toEqual(antes);
    return resultado(resposta);
  };

  it.each(PERDAS)('%s → 403 no primeiro pedido e na repetição pela chave do livro', async (_caso, perda) => {
    const [primeira, repetida] = [await novaPaga(), await novaPaga()];
    const noPrimeiro = { trava: noTitulo(primeira.titulo), perda };
    expect(await perdendo(primeira, noPrimeiro)).toBe('403 sem_permissao');

    const chave = novaChave('estorno');
    estornadaDe(await pedirEstorno(repetida, { id: repetida.id }, { chave }));
    await vencerReserva(chave);
    const naRepeticao = { trava: noTitulo(repetida.titulo), perda };
    expect(await perdendo(repetida, naRepeticao, chave)).toBe('403 sem_permissao');
  });
});

describe('os únicos do banco, quando a conferência do service não vê', () => {
  it('a mesma chave em duas movimentações sem título em comum → 409 idempotencia_conflito', async () => {
    const uma = await novaPaga();
    const outra = await parcialNa(uma);
    const chave = novaChave('estorno');
    const respostas = await emOrdem(
      naConta(uma),
      async () => pedirEstorno(uma, { id: uma.id }, { chave }),
      async () => {
        await perderReserva(chave);
        return pedirEstorno(uma, { id: outra.id }, { chave });
      },
    );
    expect(respostas.map(resultado)).toEqual(['201', '409 idempotencia_conflito']);
    expect(await centavosEm(uma.contaId)).toBe(960_000n);
    expect(await incoerenciasNa(uma.empresa)).toEqual([]);
  });

  it('um estorno que entrou sem travar o título → 409 estorno_existente, sem detalhes', async () => {
    const cena = await novaPaga();
    const GATILHO = 'trigger movimentacoes_valor_baixado';
    // Só o livro, sem a parcela: a aplicação nunca grava assim, e por isso a conferência fica de fora.
    const porFora: readonly Comando[] = [
      [`alter table movimentacoes disable ${GATILHO}`],
      [
        `insert into movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                    estorno_de_id, origem, chave_idempotencia, criado_por, pessoa_id)
         select gen_random_uuid(), organizacao_id, conta_id, data_efetiva, valor, 'entrada', 'estorno', 'Por fora',
                id, 'manual', 'por-fora-' || id, criado_por, pessoa_id
           from movimentacoes where id = $1`,
        [cena.id],
      ],
      ['set constraints all immediate'],
      [`alter table movimentacoes enable ${GATILHO}`],
    ];
    const resposta = await comPausa(porFora, async ({ pid, soltar }) => {
      const pedido = estornar(cena);
      await quemEspera(pid);
      await soltar();
      return pedido;
    });
    expect(resultado(resposta)).toBe('409 estorno_existente');
    expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
    expect(await noBanco(cena.titulo.tituloId)).toMatchObject({ versao: cena.titulo.versao });
    // A parcela volta a bater com o livro: outro arquivo no mesmo banco confere todas.
    await comoDonoEmTransacao(async (x) => parcelaAcompanhaOLivro(cena.titulo.parcelas[0] ?? '', x));
  });
});
