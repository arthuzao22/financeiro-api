// S6.4d2 (QA) · PATCH /titulos/:id com pedido de excesso de multa e juros pendente (RN-10, RN-18; D72 b, D76 c):
// cada campo sensível, um a um, encerra os pedidos; o que não é sensível, o agendamento, a baixa parcial e a
// edição recusada os mantêm.
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { porPessoas, type RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools, inserirPessoa } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { hoje } from '../../assinaturas/__tests__/cenario-de-assinaturas.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { pagar } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { patchAgendamento } from '../../titulos/__tests__/apoio-de-agendamento.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { auditoriasCompletas, fotografar } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import {
  editarDurante,
  manual,
  parcela,
  parcelaEm,
  percentual,
  recusaDe,
} from '../../titulos/__tests__/apoio-de-edicao.js';
import { type Titulo, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import { aprovar, type Mesa, mesaNa, ok, tituloAgora } from './apoio-de-decisoes.js';
import {
  aberto,
  boletoDe,
  comBoleto,
  conferirEncerrados,
  conferirMantidos,
  deDuas,
  editarPor,
  ENCARGOS,
  excessosDe,
  ligarRegra,
  tetoCaiu,
  tudoDe,
} from './apoio-de-encerramento.js';
import { regraDoExcesso, valorNovo } from './apoio-de-excesso.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Um app no arquivo todo; uma empresa por grupo, pelas 30 escritas por minuto de cada pessoa. */
const app = novaApp();

interface Sala {
  readonly m: Mesa;
  readonly regra: RegraDoCenario;
}

/** Davi pede; Ana ou Bia decidem. */
async function novaSala(): Promise<Sala> {
  const m = await mesaNa(app);
  return { m, regra: await regraDoExcesso(m, porPessoas(1, 1, [m.ana.usuarioId, m.bia.usuarioId])) };
}

type Corpo = (m: Mesa, t: Titulo) => object | Promise<object>;

/** As duas parcelas do título, com o que muda em cada uma. */
const duas = (t: Titulo, a: object, b: object = {}): object => {
  const [x, y] = [parcelaEm(t, 0), parcelaEm(t, 1)];
  const lida = ({ id, valor, vencimento }: typeof x): object => ({ id, valor, vencimento });
  return { parcelamento: manual({ ...lida(x), ...a }, { ...lida(y), ...b }) };
};
const comEncargos = (mudanca: object) => (): object => ({ encargos: { ...ENCARGOS, ...mudanca } });

const DE_DUAS: readonly (readonly [campo: string, corpo: Corpo])[] = [
  ['valor total', (_m, t) => duas(t, { valor: valorNovo(6500) })],
  [
    'valor das parcelas, com o mesmo total',
    (_m, t) => duas(t, { valor: parcelaEm(t, 1).valor }, { valor: parcelaEm(t, 0).valor }),
  ],
  ['vencimento', (_m, t) => duas(t, { vencimento: '2027-03-20' })],
  [
    'parcela nova',
    (_m, t) => {
      const [a, b] = [parcelaEm(t, 0), parcelaEm(t, 1)];
      const nova = parcela(valorNovo(8000), '2027-05-10');
      return {
        parcelamento: manual(
          parcela(a.valor, a.vencimento, a.id),
          parcela(b.valor, b.vencimento, b.id),
          nova,
        ),
      };
    },
  ],
  ['pessoa', async (m) => ({ pessoaId: await outraPessoa(m) })],
  ['multa', comEncargos({ multa: '2.5' })],
  ['juros', comEncargos({ jurosAoMes: '0.5' })],
  ['desconto', comEncargos({ desconto: '5.01' })],
  ['data do desconto', comEncargos({ descontoAte: '2027-03-02' })],
  ['rateio', (m) => ({ rateio: percentual([m.ref.categorias[1], '100']) })],
];

const soAPrimeira: Corpo = (_m, t) => {
  const { id, valor, vencimento } = parcelaEm(t, 0);
  return { parcelamento: manual(parcela(valor, vencimento, id)) };
};

const outraPessoa = async (m: Mesa): Promise<string> =>
  inserirPessoa({ organizacaoId: m.ref.empresa, ehFornecedor: true });

const SITUACOES = [
  { situacao: 'aprovado, cai numa regra', aprovado: true, cai: true },
  { situacao: 'aprovado, fora de toda regra', aprovado: true, cai: false },
  { situacao: 'nunca aprovado, cai numa regra', aprovado: false, cai: true },
  { situacao: 'nunca aprovado, fora de toda regra', aprovado: false, cai: false },
] as const;
type Situacao = (typeof SITUACOES)[number];

interface EdicaoSensivel {
  readonly sala: Sala;
  readonly t: Titulo;
  readonly corpo: Corpo;
  readonly canceladas?: number;
}

const vezes = (acao: string, quantas: number): string[] => Array.from({ length: quantas }, () => acao);

/** Bia edita com os pedidos pendentes em todas as parcelas; confere o título, os pedidos e a auditoria. */
async function editaEEncerra({ cai, aprovado }: Situacao, e: EdicaoSensivel): Promise<void> {
  const { sala, t, corpo, canceladas = 0 } = e;
  const { m, regra } = sala;
  await ligarRegra(m, cai);
  const ids = await excessosDe(m, t, { regra, por: m.davi });
  const jaAuditadas = (await auditoriasCompletas(t.id)).length;

  const depois = tituloDe(statusDe(await editarPor(m, { t: t, por: m.bia }, await corpo(m, t)), 200));

  const status = cai ? 'aguardando_aprovacao' : 'aberto';
  expect(depois).toMatchObject({ status, aprovadoEm: null, versao: t.versao + (cai ? 2 : 1) });
  await conferirEncerrados(t, ids, { por: m.bia, acao: 'titulo.editar' });
  const acoes = (await auditoriasCompletas(t.id)).slice(jaAuditadas).map((r) => r.acao);
  expect(acoes).toEqual([
    ...vezes('aprovacao.cancelar', ids.length),
    ...vezes('parcela.cancelar', canceladas),
    'titulo.editar',
    ...(cai ? ['aprovacao.abrir', 'titulo.voltar_para_aprovacao'] : []),
  ]);
  expect((await fotografar(t.id)).solicitacoes.map((s) => s.status)).toEqual([
    ...(aprovado ? ['aprovada'] : []),
    ...vezes('cancelada', ids.length),
    ...(cai ? ['pendente'] : []),
  ]);
}

describe.each(SITUACOES)('RN-10: campo sensível com excesso pendente, título $situacao', (situacao) => {
  let sala: Sala;
  beforeAll(async () => {
    sala = await novaSala();
  });

  it.each(DE_DUAS)('%s → 200, os dois pedidos cancelados', async (_campo, corpo) => {
    const t = await aberto(sala.m, deDuas, situacao.aprovado);
    await editaEEncerra(situacao, { sala, t, corpo });
  });

  it('parcela cancelada → 200, os dois pedidos cancelados, inclusive o da parcela que saiu', async () => {
    const t = await aberto(sala.m, deDuas, situacao.aprovado);
    await editaEEncerra(situacao, { sala, t, corpo: soAPrimeira, canceladas: 1 });
  });

  it.each<readonly [string, Corpo]>([
    ['tirada', () => ({ linhaDigitavel: null })],
    ['trocada por outra', (_m, t) => ({ linhaDigitavel: boletoDe(t.valorTotal, '237') })],
  ])('linha digitável %s → 200, o pedido cancelado', async (_caso, corpo) => {
    const t = await aberto(sala.m, comBoleto, situacao.aprovado);
    await editaEEncerra(situacao, { sala, t, corpo });
  });

  it('teto já aprovado cai; o pedido segue aprovada e o pendente da outra parcela é cancelado', async () => {
    const { m, regra } = sala;
    const t = await aberto(m, deDuas, situacao.aprovado);
    await ligarRegra(m, situacao.cai);
    const [decidido = '', pendente = ''] = await excessosDe(m, t, { regra, por: m.davi });
    await ok(aprovar(m, decidido, m.ana));
    expect(await tetoCaiu(decidido)).toBe(false);

    statusDe(await editarPor(m, { t: t, por: m.bia }, duas(t, { vencimento: '2027-03-21' })), 200);

    expect(await tetoCaiu(decidido)).toBe(true);
    const statusDosPedidos = (await fotografar(t.id)).solicitacoes.map((s) => s.status);
    expect(statusDosPedidos.filter((s) => s === 'aprovada')).toHaveLength(situacao.aprovado ? 2 : 1);
    await conferirEncerrados(t, [pendente], { por: m.bia, acao: 'titulo.editar' });
  });
});

interface Aberto extends Sala {
  readonly t: Titulo;
  readonly ids: readonly string[];
}

let outraSala: Sala;
beforeAll(async () => {
  outraSala = await novaSala();
});

/** Título com um pedido pendente em cada parcela; a regra da mesa volta a valer. */
async function comPedidos(aprovado = true, extras = deDuas): Promise<Aberto> {
  const t = await aberto(outraSala.m, extras, aprovado);
  await ligarRegra(outraSala.m, true);
  return {
    ...outraSala,
    t,
    ids: await excessosDe(outraSala.m, t, { regra: outraSala.regra, por: outraSala.m.davi }),
  };
}

/** O pedido continua valendo: Ana ainda o decide. */
async function seguemDecidiveis({ m, ids }: Aberto): Promise<void> {
  await conferirMantidos(ids);
  for (const id of ids) await ok(aprovar(m, id, m.ana));
}

describe('Edição não sensível, agendamento e baixa parcial mantêm o pedido', () => {
  it.each<readonly [string, Corpo]>([
    ['descrição', () => ({ descricao: 'Outra descrição' })],
    ['documento', () => ({ documentoNumero: 'NF 77' })],
    ['competência', () => ({ competencia: '2027-02' })],
    ['conta prevista', (m) => ({ contaPrevistaId: m.ref.contaId })],
    [
      'campos sensíveis reenviados iguais',
      (_m, t) => ({ ...duas(t, {}), encargos: ENCARGOS, descricao: 'X' }),
    ],
  ])('%s → 200, aprovado segue aprovado e o pedido, decidível', async (_campo, corpo) => {
    const a = await comPedidos();
    const depois = tituloDe(
      statusDe(await editarPor(a.m, { t: a.t, por: a.m.bia }, await corpo(a.m, a.t)), 200),
    );
    expect(depois).toMatchObject({ status: 'aberto', aprovadoEm: a.t.aprovadoEm, versao: a.t.versao + 1 });
    await seguemDecidiveis(a);
    expect([await tetoCaiu(a.ids[0] ?? ''), await tetoCaiu(a.ids[1] ?? '')]).toEqual([false, false]);
  });

  it('agendar a parcela do pedido', async () => {
    const a = await comPedidos();
    const { id, versao } = parcelaEm(a.t, 0);
    const corpo = { versao, dataProgramada: '2027-03-05', contaPrevistaId: a.m.ref.contaId };
    statusDe(await patchAgendamento(a.m.app, a.m.caio.sessao, { id, corpo }), 200);
    await seguemDecidiveis(a);
  });

  it('RN-13: baixa parcial na parcela do pedido; depois dela, a edição sensível é recusada', async () => {
    const a = await comPedidos();
    statusDe(await pagarParte(a), 201);
    await conferirMantidos(a.ids);

    const pago = await tituloAgora(a.m, a.t.id);
    const antes = await tudoDe(a.t, a.ids);
    const recusa = await editarPor(a.m, { t: pago, por: a.m.bia }, duas(pago, { vencimento: '2027-03-20' }));

    expect(recusaDe(recusa)).toMatchObject({ status: 422, codigo: 'titulo_com_baixas' });
    expect(await tudoDe(a.t, a.ids)).toEqual(antes);
    await seguemDecidiveis(a);
  });
});

describe('Edição recusada não encerra nada', () => {
  it.each<readonly [string, Corpo, number, string]>([
    [
      'versão velha',
      (_m, t) => ({ ...duas(t, { vencimento: '2027-03-20' }), versao: 1 }),
      409,
      'estado_alterado',
    ],
    [
      'sem a justificativa do aprovado',
      (_m, t) => ({ ...duas(t, { vencimento: '2027-03-20' }), justificativa: '' }),
      422,
      'justificativa_obrigatoria',
    ],
    [
      'pessoa inexistente',
      () => ({ pessoaId: '019b0000-0000-7000-8000-000000000009' }),
      422,
      'pessoa_inexistente',
    ],
    [
      'desconto maior que a parcela',
      () => ({ encargos: { ...ENCARGOS, desconto: '9999.00' } }),
      422,
      'encargos_invalidos',
    ],
  ])('%s', async (...caso) => {
    const [, corpo, status, codigo] = caso;
    const a = await comPedidos();
    const antes = await tudoDe(a.t, a.ids);

    const resposta = await editarPor(a.m, { t: a.t, por: a.m.bia }, await corpo(a.m, a.t));

    expect(recusaDe(resposta)).toMatchObject({ status, codigo });
    expect(await tudoDe(a.t, a.ids)).toEqual(antes);
    await seguemDecidiveis(a);
  });

  it('possível duplicidade sem confirmar (RN-07b)', async () => {
    const [outro, a] = [await comPedidos(), await comPedidos()];
    const antes = await tudoDe(a.t, a.ids);

    const igual = duas(a.t, { valor: parcelaEm(outro.t, 0).valor });
    const resposta = await editarPor(a.m, { t: a.t, por: a.m.bia }, igual);

    expect(recusaDe(resposta)).toMatchObject({ status: 422, codigo: 'possivel_duplicidade' });
    expect(await tudoDe(a.t, a.ids)).toEqual(antes);
  });

  it('RN-07a: o banco recusa a linha depois de encerrar o pedido → 409 e tudo volta', async () => {
    const outro = await aberto(outraSala.m, comBoleto, true);
    const a = await comPedidos(true, comBoleto);
    const linhaDigitavel = boletoDe(a.t.valorTotal, '341');
    const antes = await tudoDe(a.t, a.ids);

    const resposta = await editarDurante(
      async (x) => {
        await x.query(`set local session_replication_role = 'replica'`);
        await x.query('update titulos set linha_digitavel = $2 where id = $1', [outro.id, linhaDigitavel]);
      },
      async () => editarPor(a.m, { t: a.t, por: a.m.bia }, { linhaDigitavel }),
    );

    expect(recusaDe(resposta)).toMatchObject({ status: 409, codigo: 'linha_digitavel_duplicada' });
    expect(await tudoDe(a.t, a.ids)).toEqual(antes);
    await seguemDecidiveis(a);
  });
});

/** Caio paga R$ 100,00 da primeira parcela, hoje, sem encargos. */
async function pagarParte({ m, t }: Aberto): Promise<Response> {
  const { empresa, usuarioId, pessoaId, contaId, sessao, categorias } = m.ref;
  const cena = { app: m.app, sessao, empresa, usuarioId, pessoaId, contaId, categoriaId: categorias[0] };
  const titulo = { tituloId: t.id, parcelas: t.parcelas.map((p) => p.id), versao: t.versao };
  return pagar(cena, { titulo, corpo: { dataEfetiva: hoje().paraTexto(), valorPago: '100.00' } });
}
