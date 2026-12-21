// S4.4 · GET /parcelas (agenda por parcela, D53 i, j) no Postgres real, pelo service com o relógio
// fixo: janelas vencidas, hoje e semana nas cinco datas do parecer do finance-analyst, estados que
// ficam fora (liquidada, cancelada) e dentro (aguardando_aprovacao, parcial com saldo), 400 das
// combinações proibidas pela rota, cursor com empates de vencimento, fuso de São Paulo e isolamento.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { ParcelaDaAgendaSchema } from '../openapi/titulos.respostas.js';
import { ListarParcelasValidator } from '../validators/listar-parcelas.validator.js';
import {
  agendaEm,
  type Consulta,
  type EmpresaDeConsulta,
  empresaDeConsulta,
  gravarTitulo,
  type Relogio,
  todasAsParcelas,
  todosOsTitulos,
  totaisEm,
} from './apoio-de-consultas.js';
import { referencias } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Meio-dia em São Paulo (UTC−3) do dia dado. */
const meioDia = (dia: string): string => `${dia}T15:00:00Z`;

async function vencimentos(r: Relogio, consulta: Consulta): Promise<string[]> {
  return (await todasAsParcelas(r, consulta)).map((parcela) => parcela.vencimento);
}

interface LinhaDaTabela {
  readonly hoje: string;
  readonly ontem: string;
  readonly amanha: string;
  readonly domingo: string;
  readonly segunda: string;
  readonly semana: readonly string[];
}

const SEGUNDA_08: LinhaDaTabela = {
  hoje: '2027-03-08',
  ontem: '2027-03-07',
  amanha: '2027-03-09',
  domingo: '2027-03-14',
  segunda: '2027-03-15',
  semana: ['2027-03-08', '2027-03-09', '2027-03-14'],
};

/** A tabela de janelas do parecer (parcela aberta em ontem, hoje, amanhã, domingo e segunda seguinte). */
const TABELA: readonly [string, LinhaDaTabela][] = [
  [
    'dom 07/03/2027',
    {
      hoje: '2027-03-07',
      ontem: '2027-03-06',
      amanha: '2027-03-08',
      domingo: '2027-03-07',
      segunda: '2027-03-08',
      semana: ['2027-03-07'],
    },
  ],
  ['seg 08/03/2027', SEGUNDA_08],
  [
    'sex 12/03/2027',
    {
      hoje: '2027-03-12',
      ontem: '2027-03-11',
      amanha: '2027-03-13',
      domingo: '2027-03-14',
      segunda: '2027-03-15',
      semana: ['2027-03-12', '2027-03-13', '2027-03-14'],
    },
  ],
  [
    'sex 26/02/2027',
    {
      hoje: '2027-02-26',
      ontem: '2027-02-25',
      amanha: '2027-02-27',
      domingo: '2027-02-28',
      segunda: '2027-03-01',
      semana: ['2027-02-26', '2027-02-27', '2027-02-28'],
    },
  ],
  [
    'sex 31/12/2027',
    {
      hoje: '2027-12-31',
      ontem: '2027-12-30',
      amanha: '2028-01-01',
      domingo: '2028-01-02',
      segunda: '2028-01-03',
      semana: ['2027-12-31', '2028-01-01', '2028-01-02'],
    },
  ],
];

/** Uma parcela aberta por data (sem repetir); a de hoje é parcial: 33,34 com 10,00 baixado. */
async function cenarioDaLinha(linha: LinhaDaTabela): Promise<EmpresaDeConsulta> {
  const e = await empresaDeConsulta();
  const datas = new Set([linha.ontem, linha.amanha, linha.domingo, linha.segunda]);
  datas.delete(linha.hoje);
  await gravarTitulo(e, { parcelas: [{ valor: '33.34', vencimento: linha.hoje, baixado: '10.00' }] });
  for (const vencimento of datas) {
    await gravarTitulo(e, { parcelas: [{ valor: '50.00', vencimento }] });
  }
  return e;
}

describe('Janelas da agenda nas datas do parecer (D53 i)', () => {
  it.each(TABELA)('hoje %s: vencidas, hoje, semana e fora de todas', async (_dia, linha) => {
    const r = { e: await cenarioDaLinha(linha), agora: meioDia(linha.hoje) };
    expect(await vencimentos(r, { janela: 'vencidas' })).toEqual([linha.ontem]);
    expect(await vencimentos(r, { janela: 'hoje' })).toEqual([linha.hoje]);
    expect(await vencimentos(r, { janela: 'semana' })).toEqual(linha.semana);
    const emAlguma = new Set([linha.ontem, ...linha.semana]);
    const todas = await vencimentos(r, {});
    expect(todas.filter((dia) => !emAlguma.has(dia))).toEqual([linha.segunda]);
  });

  it('D53 i: a parcial de hoje entra em hoje e semana com saldo 23.34, vencida false', async () => {
    const linha = SEGUNDA_08;
    const r = { e: await cenarioDaLinha(linha), agora: meioDia(linha.hoje) };
    const [deHoje] = z
      .array(ParcelaDaAgendaSchema.strict())
      .parse(await todasAsParcelas(r, { janela: 'hoje' }));
    expect(deHoje).toMatchObject({
      valor: '33.34',
      valorBaixado: '10.00',
      saldo: '23.34',
      status: 'parcial',
      vencimento: '2027-03-08',
      dataProgramada: null,
      dataPrevista: '2027-03-08',
      vencida: false,
    });
    const naSemana = await todasAsParcelas(r, { janela: 'semana' });
    expect(naSemana.find((parcela) => parcela.id === deHoje?.id)?.saldo).toBe('23.34');
  });

  it('D53 i: janela=hoje&situacao=parcial → só a parcial; situacao=aberta → nenhuma', async () => {
    const linha = SEGUNDA_08;
    const r = { e: await cenarioDaLinha(linha), agora: meioDia(linha.hoje) };
    expect(await vencimentos(r, { janela: 'hoje', situacao: 'parcial' })).toEqual(['2027-03-08']);
    expect(await vencimentos(r, { janela: 'hoje', situacao: 'aberta' })).toEqual([]);
    expect(await vencimentos(r, { janela: 'vencidas', situacao: 'aberta' })).toEqual(['2027-03-07']);
  });

  it('D53 i: hoje ⊂ semana e vencidas ∩ semana = ∅ (todas as linhas da tabela)', async () => {
    for (const [, linha] of TABELA) {
      const r = { e: await cenarioDaLinha(linha), agora: meioDia(linha.hoje) };
      const ids = async (janela: string): Promise<Set<string>> =>
        new Set((await todasAsParcelas(r, { janela })).map((parcela) => parcela.id));
      const [vencidas, hoje, semana] = [await ids('vencidas'), await ids('hoje'), await ids('semana')];
      expect([...hoje].every((id) => semana.has(id))).toBe(true);
      expect([...vencidas].filter((id) => semana.has(id))).toEqual([]);
    }
  });
});

describe('Estados na agenda (D53 b, i; parecer L1)', () => {
  it('liquidada vencendo hoje e cancelada vencida ontem: fora de todas as janelas e do padrão em_aberto', async () => {
    const e = await empresaDeConsulta();
    const liquidada = await gravarTitulo(e, {
      status: 'liquidado',
      parcelas: [{ valor: '10.00', vencimento: '2027-03-08', baixado: '10.00' }],
    });
    const cancelada = await gravarTitulo(e, {
      status: 'cancelado',
      parcelas: [{ valor: '10.00', vencimento: '2027-03-07' }],
    });
    const r = { e, agora: meioDia('2027-03-08') };
    for (const consulta of [{}, { janela: 'vencidas' }, { janela: 'hoje' }, { janela: 'semana' }]) {
      expect(await todasAsParcelas(r, consulta)).toEqual([]);
    }
    const todas = await todasAsParcelas(r, { situacao: 'todas' });
    expect(todas.map((parcela) => [parcela.id, parcela.status, parcela.saldo])).toEqual([
      [cancelada.parcelas[0], 'cancelada', '0.00'],
      [liquidada.parcelas[0], 'liquidada', '0.00'],
    ]);
    expect((await todasAsParcelas(r, { situacao: 'cancelada' }))[0]?.titulo).toMatchObject({
      status: 'cancelado',
      quantidadeDeParcelas: 1,
    });
  });

  it('parecer L1: parcela de título aguardando_aprovacao entra na semana (titulo.status no DTO)', async () => {
    const e = await empresaDeConsulta();
    const { id } = await gravarTitulo(e, {
      status: 'aguardando_aprovacao',
      parcelas: [{ valor: '10.00', vencimento: '2027-03-09' }],
    });
    const semana = await todasAsParcelas({ e, agora: meioDia('2027-03-08') }, { janela: 'semana' });
    expect(semana.map((parcela) => [parcela.titulo.id, parcela.titulo.status])).toEqual([
      [id, 'aguardando_aprovacao'],
    ]);
  });

  it('filtros tipo e pessoa e o período inclusivo sem janela', async () => {
    const e = await empresaDeConsulta();
    await gravarTitulo(e, { parcelas: [{ valor: '1.00', vencimento: '2027-03-01' }] });
    const receber = await gravarTitulo(e, {
      tipo: 'receber',
      parcelas: [{ valor: '2.00', vencimento: '2027-03-02' }],
    });
    await gravarTitulo(e, { parcelas: [{ valor: '3.00', vencimento: '2027-03-03' }] });
    const r = { e, agora: meioDia('2027-03-08') };
    expect(await vencimentos(r, { tipo: 'receber' })).toEqual(['2027-03-02']);
    expect((await todasAsParcelas(r, { tipo: 'receber' }))[0]?.titulo.id).toBe(receber.id);
    expect(await vencimentos(r, { vencimentoDe: '2027-03-02', vencimentoAte: '2027-03-03' })).toEqual([
      '2027-03-02',
      '2027-03-03',
    ]);
    expect(await vencimentos(r, { pessoaId: e.pessoaId })).toHaveLength(3);
  });
});

describe('Combinações proibidas pela rota (D53 j)', () => {
  it('janela com situacao liquidada|cancelada|todas ou com período → 400 validacao', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const consultas = [
      'janela=hoje&situacao=liquidada',
      'janela=semana&situacao=cancelada',
      'janela=vencidas&situacao=todas',
      'janela=hoje&vencimentoDe=2027-03-01',
      'janela=semana&vencimentoAte=2027-03-31',
    ];
    for (const consulta of consultas) {
      const resposta = await request(app)
        .get(`/api/v1/parcelas?${consulta}`)
        .set('Cookie', `sid=${ref.sessao.sid}`)
        .set('X-CSRF-Token', ref.sessao.csrf);
      expect([consulta, resposta.status, erroDe(resposta).codigo]).toEqual([consulta, 400, 'validacao']);
    }
  });
});

describe('Cursor da agenda (vencimento, id)', () => {
  it('60 parcelas no mesmo vencimento + 3 em volta, limite 7: sem repetir nem pular, em (vencimento, id)', async () => {
    const e = await empresaDeConsulta();
    const mesmoDia: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      mesmoDia.push(
        ...(await gravarTitulo(e, { parcelas: [{ valor: '1.00', vencimento: '2027-03-15' }] })).parcelas,
      );
    }
    const antes = await gravarTitulo(e, { parcelas: [{ valor: '1.00', vencimento: '2027-03-14' }] });
    const depois = await gravarTitulo(e, {
      parcelas: [
        { valor: '1.00', vencimento: '2027-03-16' },
        { valor: '1.00', vencimento: '2027-03-17' },
      ],
    });
    const servico = agendaEm(meioDia('2027-03-08'));
    const validador = new ListarParcelasValidator();
    const vistos: string[] = [];
    let cursor: string | null = null;
    let paginas = 0;
    do {
      const consulta: Consulta = cursor === null ? { limite: '7' } : { limite: '7', cursor };
      const pagina = await servico.listar(e.ator, validador.validar(consulta));
      vistos.push(...pagina.itens.map((parcela) => parcela.id));
      cursor = pagina.proximoCursor;
      paginas += 1;
    } while (cursor !== null);
    expect(paginas).toBe(9);
    expect(vistos).toEqual([...antes.parcelas, ...[...mesmoDia].sort(), ...depois.parcelas]);
  }, 30_000);

  it('cursor adulterado → 400 cursor_invalido', async () => {
    const e = await empresaDeConsulta();
    const servico = agendaEm(meioDia('2027-03-08'));
    const lixo = Buffer.from(JSON.stringify({ vencimento: '2027-02-30', id: 'x' })).toString('base64url');
    await expect(
      servico.listar(e.ator, new ListarParcelasValidator().validar({ cursor: lixo })),
    ).rejects.toMatchObject({ codigo: 'cursor_invalido' });
  });
});

describe('Fuso da empresa (America/Sao_Paulo; D53 c, i)', () => {
  async function cenarioDoFuso(): Promise<{ e: EmpresaDeConsulta; domingo: string; segunda: string }> {
    const e = await empresaDeConsulta();
    const domingo =
      (await gravarTitulo(e, { parcelas: [{ valor: '70.00', vencimento: '2027-03-07' }] })).parcelas[0] ?? '';
    const segunda =
      (await gravarTitulo(e, { parcelas: [{ valor: '80.00', vencimento: '2027-03-08' }] })).parcelas[0] ?? '';
    return { e, domingo, segunda };
  }

  it('00:30 de segunda em SP (2027-03-08T03:30Z) → hoje 08/03: a de domingo é vencida', async () => {
    const { e, domingo, segunda } = await cenarioDoFuso();
    const r = { e, agora: '2027-03-08T03:30:00Z' };
    const vencidas = await todasAsParcelas(r, { janela: 'vencidas' });
    expect(vencidas.map((parcela) => [parcela.id, parcela.vencida])).toEqual([[domingo, true]]);
    expect((await todasAsParcelas(r, { janela: 'hoje' })).map((parcela) => parcela.id)).toEqual([segunda]);
    expect((await todosOsTitulos(r, { vencidos: 'true' })).map((t) => t.vencido)).toEqual([true]);
    expect((await totaisEm(r)).pagar.saldoVencido).toBe('70.00');
  });

  it.each([
    ['23:59:59 de domingo em SP (2027-03-08T02:59:59Z)', '2027-03-08T02:59:59Z'],
    ['22:00 de domingo em SP (2027-03-08T01:00Z; em UTC já é segunda)', '2027-03-08T01:00:00Z'],
  ])('%s → hoje 07/03: a de domingo em hoje e semana, a de segunda em nenhuma', async (_caso, agora) => {
    const { e, domingo } = await cenarioDoFuso();
    const r = { e, agora };
    expect(await todasAsParcelas(r, { janela: 'vencidas' })).toEqual([]);
    const hoje = await todasAsParcelas(r, { janela: 'hoje' });
    expect(hoje.map((parcela) => [parcela.id, parcela.vencida])).toEqual([[domingo, false]]);
    expect((await todasAsParcelas(r, { janela: 'semana' })).map((parcela) => parcela.id)).toEqual([domingo]);
    expect(await todosOsTitulos(r, { vencidos: 'true' })).toEqual([]);
    expect((await totaisEm(r)).pagar.saldoVencido).toBe('0.00');
  });
});

describe('Isolamento da agenda', () => {
  it('as parcelas da empresa B nunca aparecem na agenda de A (padrão, todas e cada janela)', async () => {
    const a = await empresaDeConsulta();
    const b = await empresaDeConsulta();
    const deA = await gravarTitulo(a, { parcelas: [{ valor: '10.00', vencimento: '2027-03-08' }] });
    await gravarTitulo(b, { parcelas: [{ valor: '10.00', vencimento: '2027-03-08' }] });
    await gravarTitulo(b, { parcelas: [{ valor: '10.00', vencimento: '2027-03-07' }] });
    const r = { e: a, agora: meioDia('2027-03-08') };
    for (const consulta of [{}, { situacao: 'todas' }, { janela: 'hoje' }, { janela: 'semana' }]) {
      const titulos = (await todasAsParcelas(r, consulta)).map((parcela) => parcela.titulo.id);
      expect(titulos).toEqual([deA.id]);
    }
    expect(await todasAsParcelas(r, { janela: 'vencidas' })).toEqual([]);
  });
});
