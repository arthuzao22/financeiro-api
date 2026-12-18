// S4.6 · PATCH /parcelas/:id/agendamento (D55), bordas no Postgres real: os cenários do
// finance-analyst que o `parcelas-agendamento.int.test.ts` não cobre (A2, A5, A8–A10, A13, A18 com
// a parcela cancelada, A19, A20, A24, E2–E5), o CSRF, a auditoria só com o que mudou, as janelas
// J1–J9 de ponta a ponta (agendar pelo service → GET /parcelas) e as corridas pela rota.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  baixarParcela,
  inserirParcela,
  inserirTitulo,
  levarTituloA,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import {
  dono,
  encerrarPools,
  inserirConta,
  inserirPessoa,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, entrar, erroDe, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { ParcelaDaAgendaSchema } from '../openapi/titulos.respostas.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  agendar,
  auditoriasDaParcela,
  cenaDoAgendamento,
  gravadaDa,
  HOJE,
  ParcelaResposta,
  patchAgendamento,
  ROTA_DAS_PARCELAS,
} from './apoio-de-agendamento.js';
import { cliente, empresaDeConsulta, gravarTitulo, todasAsParcelas } from './apoio-de-consultas.js';
import {
  type CenaComTitulo,
  cenaT1,
  corpoP1,
  desativar,
  editar,
  editarOk,
  gravadoDo,
  iguais,
  idsDoT1,
  manual,
  parcela,
  recusaDe,
} from './apoio-de-edicao.js';
import type { Titulo } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Data programada bem no futuro (a rota usa o relógio real). */
const FUTURO = '2099-01-05';
/** 01/03/2027 12:00 em São Paulo: dia em que as datas "já passadas" de 10/03 foram agendadas. */
const ANTES = '2027-03-01T15:00:00Z';

type Janela = 'vencidas' | 'hoje' | 'semana';

async function janelasDe(
  e: Awaited<ReturnType<typeof empresaDeConsulta>>,
  agora: string = HOJE,
): Promise<Record<Janela, string[]>> {
  const ids = async (janela: Janela): Promise<string[]> =>
    (await todasAsParcelas({ e, agora }, { janela })).map((p) => p.id);
  return { vencidas: await ids('vencidas'), hoje: await ids('hoje'), semana: await ids('semana') };
}

/** O título da cena com a versão de depois de um agendamento (cada agendamento sobe 1). */
const naVersao = (t: Titulo, versao: number): Titulo => ({ ...t, versao });

const parcelaDe = (t: Titulo, id: string): Titulo['parcelas'][number] | undefined =>
  t.parcelas.find((p) => p.id === id);

describe('Agendar pelo service: bordas (D55, cenários A)', () => {
  it('A2 (D55 c, h): data programada = hoje → 200 e a parcela entra em hoje e semana', async () => {
    const { e, p } = await cenaDoAgendamento();

    const dto = await agendar(e, { id: p[0], corpo: { versao: 1, dataProgramada: '2027-03-10' } });

    expect(dto).toMatchObject({ dataProgramada: '2027-03-10', dataPrevista: '2027-03-10', vencida: false });
    expect(await janelasDe(e)).toEqual({ vencidas: [], hoje: [p[0]], semana: [p[0]] });
  });

  it('A5 (D55 c): depois do vencimento → 200; dataPrevista 20/03, sem encargo; vencida só depois de 15/03', async () => {
    const { e, p } = await cenaDoAgendamento();

    const dto = await agendar(e, { id: p[0], corpo: { versao: 1, dataProgramada: '2027-03-20' } });
    const em16 = (await todasAsParcelas({ e, agora: '2027-03-16T15:00:00Z' })).find((x) => x.id === p[0]);

    expect(dto).toMatchObject({
      vencimento: '2027-03-15',
      dataPrevista: '2027-03-20',
      valor: '333.33',
      saldo: '333.33',
      vencida: false,
    });
    expect(em16).toMatchObject({ dataPrevista: '2027-03-20', saldo: '333.33', vencida: true });
  });

  it('A8 (D55 c): data programada já passada (08/03) → desagendar 200', async () => {
    const { e, p } = await cenaDoAgendamento();
    await agendar(e, { id: p[0], corpo: { versao: 1, dataProgramada: '2027-03-08' }, agora: ANTES });

    const dto = await agendar(e, { id: p[0], corpo: { versao: 2, dataProgramada: null } });

    expect(dto).toMatchObject({ dataProgramada: null, dataPrevista: '2027-03-15', versao: 3 });
  });

  it('A9 (D55 c): data passada gravada e só a conta muda → 200; a data fica e não é reconferida', async () => {
    const { e, p, c } = await cenaDoAgendamento();
    await agendar(e, { id: p[0], corpo: { versao: 1, dataProgramada: '2027-03-08' }, agora: ANTES });

    const dto = await agendar(e, { id: p[0], corpo: { versao: 2, contaPrevistaId: c.C1 } });

    expect(dto).toMatchObject({ dataProgramada: '2027-03-08', contaPrevistaId: c.C1, versao: 3 });
  });

  it('A10 (D55 c): a mesma data passada reenviada com conta nova → 200 (a data não mudou)', async () => {
    const { e, p, c } = await cenaDoAgendamento();
    await agendar(e, { id: p[0], corpo: { versao: 1, dataProgramada: '2027-03-08' }, agora: ANTES });

    const dto = await agendar(e, {
      id: p[0],
      corpo: { versao: 2, dataProgramada: '2027-03-08', contaPrevistaId: c.C2 },
    });

    expect(dto).toMatchObject({ dataProgramada: '2027-03-08', contaPrevistaId: c.C2, versao: 3 });
  });

  it('A13 (D55 d): conta vinculada e desativada depois; troca só a data → 200 e a conta fica', async () => {
    const { e, p, c } = await cenaDoAgendamento();
    await agendar(e, { id: p[0], corpo: { versao: 1, contaPrevistaId: c.C2 } });
    await desativar('contas_financeiras', c.C2);

    const dto = await agendar(e, {
      id: p[0],
      corpo: { versao: 2, dataProgramada: '2027-03-12', contaPrevistaId: c.C2 },
    });

    expect(dto).toMatchObject({ dataProgramada: '2027-03-12', contaPrevistaId: c.C2, versao: 3 });
  });

  it.each(['aguardando_aprovacao', 'rejeitado'] as const)(
    'A19 (D55 b, P-39): título %s agenda → 200 e o status do título não muda',
    async (status) => {
      const e = await empresaDeConsulta();
      const t = await gravarTitulo(e, { status, parcelas: [{ valor: '100.00', vencimento: '2027-03-15' }] });
      const id = t.parcelas[0] ?? '';
      const versao = (await gravadaDa(id)).parcela_versao;

      await agendar(e, { id, corpo: { versao, dataProgramada: '2027-03-12' } });

      const { rows } = await dono.query<{ status: string }>(`select status from titulos where id = $1`, [
        t.id,
      ]);
      expect(rows[0]?.status).toBe(status);
      expect(await gravadaDa(id)).toMatchObject({ data_programada: '2027-03-12' });
    },
  );

  it('A24 (D55 d): pagar com conta gateway e receber com conta aplicação → 200 (sem vínculo de tipo)', async () => {
    const e = await empresaDeConsulta();
    const gateway = await inserirConta({ organizacaoId: e.organizacaoId, tipo: 'gateway' });
    const aplicacao = await inserirConta({ organizacaoId: e.organizacaoId, tipo: 'aplicacao' });
    const pagar = await gravarTitulo(e, { parcelas: [{ valor: '100.00', vencimento: '2027-03-15' }] });
    const receber = await gravarTitulo(e, {
      tipo: 'receber',
      pessoaId: await cliente(e, 'Cliente A24', null),
      parcelas: [{ valor: '100.00', vencimento: '2027-03-15' }],
    });

    const a = await agendar(e, {
      id: pagar.parcelas[0] ?? '',
      corpo: { versao: 1, contaPrevistaId: gateway },
    });
    const b = await agendar(e, {
      id: receber.parcelas[0] ?? '',
      corpo: { versao: 1, contaPrevistaId: aplicacao },
    });

    expect([a.contaPrevistaId, b.contaPrevistaId]).toEqual([gateway, aplicacao]);
  });

  it('RN-18 (D55 k): só a conta muda → antes/depois só com contaPrevistaId e versao (+ tituloId); título +1', async () => {
    const { e, tituloId, p, c } = await cenaDoAgendamento();

    await agendar(e, { id: p[1], corpo: { versao: 1, contaPrevistaId: c.C1 } });
    await agendar(e, { id: p[1], corpo: { versao: 2, dataProgramada: '2027-04-01', contaPrevistaId: c.C1 } });

    expect(await auditoriasDaParcela(p[1])).toEqual([
      {
        acao: 'parcela.agendar',
        usuario_id: e.usuarioId,
        antes: { contaPrevistaId: null, versao: 1 },
        depois: { contaPrevistaId: c.C1, versao: 2, tituloId },
      },
      {
        acao: 'parcela.agendar',
        usuario_id: e.usuarioId,
        antes: { dataProgramada: null, versao: 2 },
        depois: { dataProgramada: '2027-04-01', versao: 3, tituloId },
      },
    ]);
    expect(await gravadaDa(p[1])).toMatchObject({ parcela_versao: 3, titulo_versao: 3 });
    expect(await gravadaDa(p[0])).toMatchObject({ parcela_versao: 1, titulo_versao: 3 });
  });
});

describe('Janelas da agenda de ponta a ponta (D55 h, J1–J9, hoje qua 10/03/2027)', () => {
  // [id, vencimento, data programada (agendada em 01/03), vencidas, hoje, semana]
  const TABELA = [
    ['J1', '2027-03-12', null, false, false, true],
    ['J2', '2027-03-20', '2027-03-10', false, true, true],
    ['J3', '2027-03-05', null, true, false, false],
    ['J4', '2027-03-05', '2027-03-10', true, true, true],
    ['J5', '2027-03-05', '2027-03-12', true, false, true],
    ['J6', '2027-03-05', '2027-03-08', true, false, false],
    ['J7', '2027-03-20', '2027-03-08', false, true, true],
    ['J8', '2027-03-05', '2027-03-16', true, false, false],
    ['J9', '2027-03-12', '2027-03-20', false, false, false],
  ] as const;

  it('J1–J9: agendar pelo service e listar GET /parcelas?janela= dá a tabela do parecer', async () => {
    const e = await empresaDeConsulta();
    const nomes = new Map<string, string>();
    for (const [nome, vencimento, programada] of TABELA) {
      const t = await gravarTitulo(e, { parcelas: [{ valor: '10.00', vencimento }] });
      const id = t.parcelas[0] ?? '';
      nomes.set(id, nome);
      if (programada !== null) {
        await agendar(e, { id, corpo: { versao: 1, dataProgramada: programada }, agora: ANTES });
      }
    }

    const janelas = await janelasDe(e);
    const emNomes = (ids: readonly string[]): string[] => ids.map((id) => nomes.get(id) ?? id).sort();
    const esperado = (coluna: 3 | 4 | 5): string[] =>
      TABELA.filter((linha) => linha[coluna]).map((linha) => linha[0]);

    expect({
      vencidas: emNomes(janelas.vencidas),
      hoje: emNomes(janelas.hoje),
      semana: emNomes(janelas.semana),
    }).toEqual({ vencidas: esperado(3), hoje: esperado(4), semana: esperado(5) });
  });
});

describe('PATCH /parcelas/:id/agendamento pela rota: bordas', () => {
  it('403 csrf_invalido sem X-CSRF-Token, nada gravado', async () => {
    const cena = await cenaT1();
    const id = cena.t.parcelas[0]?.id ?? '';
    const antes = await gravadoDo(cena.t.id);

    const resposta = await request(cena.app)
      .patch(`${ROTA_DAS_PARCELAS}/${id}/agendamento`)
      .set('Cookie', `sid=${cena.ref.sessao.sid}`)
      .set('Idempotency-Key', novaChave('parcelas'))
      .send({ versao: 1, dataProgramada: FUTURO });

    expect([resposta.status, erroDe(resposta).codigo]).toEqual([403, 'csrf_invalido']);
    expect(await gravadoDo(cena.t.id)).toEqual(antes);
  });

  it('A18 (D55 b): parcela cancelada pelo reparcelamento num título aberto → 422 parcela_nao_agendavel', async () => {
    const cena = await cenaT1();
    const { c } = idsDoT1(cena.t);
    await editarOk(cena, corpoP1(cena.t));
    const versao = (await gravadaDa(c)).parcela_versao;

    const resposta = await patchAgendamento(cena.app, cena.ref.sessao, {
      id: c,
      corpo: { versao, dataProgramada: FUTURO },
    });

    expect(recusaDe(resposta)).toEqual({
      status: 422,
      codigo: 'parcela_nao_agendavel',
      detalhes: { statusDaParcela: 'cancelada', statusDoTitulo: 'aberto' },
    });
  });

  it('A20 (RN-05, D55 b): título com P1 parcial: PATCH /titulos → 422 titulo_com_baixas; agendar P2 → 200', async () => {
    const cena = await cenaT1();
    const { a, b } = idsDoT1(cena.t);
    await baixarParcela(a, '10.00');

    const edicao = await editar(cena.app, cena.ref.sessao, {
      id: cena.t.id,
      corpo: { versao: 1, contaPrevistaId: cena.ref.contaId },
    });
    const agendamento = await patchAgendamento(cena.app, cena.ref.sessao, {
      id: b,
      corpo: { versao: 1, dataProgramada: FUTURO, contaPrevistaId: cena.ref.contaId },
    });

    expect(recusaDe(edicao)).toMatchObject({ status: 422, codigo: 'titulo_com_baixas' });
    expect(agendamento.status, JSON.stringify(agendamento.body)).toBe(200);
    expect(ParcelaResposta.parse(agendamento.body).dados).toMatchObject({
      dataProgramada: FUTURO,
      contaPrevistaId: cena.ref.contaId,
    });
  });
});

describe('Edição do título depois do agendamento (D55 g, i; E2–E5)', () => {
  async function agendarNaCena(cena: CenaComTitulo, id: string, corpo: object): Promise<void> {
    const resposta = await patchAgendamento(cena.app, cena.ref.sessao, {
      id,
      corpo: { versao: 1, ...corpo },
    });
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  }

  it('E2: PATCH /titulos com a versão nova troca a conta de todas; P1 mantém a data programada', async () => {
    const cena = await cenaT1();
    const { a } = idsDoT1(cena.t);
    const outra = await inserirConta({ organizacaoId: cena.ref.empresa });
    await agendarNaCena(cena, a, { dataProgramada: FUTURO, contaPrevistaId: outra });

    const depois = await editarOk(cena, { contaPrevistaId: cena.ref.contaId }, naVersao(cena.t, 2));

    expect(depois.parcelas.map((p) => p.contaPrevistaId)).toEqual([
      cena.ref.contaId,
      cena.ref.contaId,
      cena.ref.contaId,
    ]);
    expect(parcelaDe(depois, a)?.dataProgramada).toBe(FUTURO);
  });

  it('E3: P1 com conta pelo agendamento; a edição acrescenta P4 → P4 sem conta, P1 mantém a dela', async () => {
    const cena = await cenaT1();
    const { a, b, c } = idsDoT1(cena.t);
    await agendarNaCena(cena, a, { contaPrevistaId: cena.ref.contaId });

    const depois = await editarOk(
      cena,
      {
        parcelamento: manual(
          parcela('33.33', '2027-01-10', a),
          parcela('33.33', '2027-02-10', b),
          parcela('23.34', '2027-03-10', c),
          parcela('10.00', '2027-04-10'),
        ),
      },
      naVersao(cena.t, 2),
    );

    const nova = depois.parcelas.find((p) => ![a, b, c].includes(p.id));
    expect(nova).toMatchObject({ contaPrevistaId: null, dataProgramada: null });
    expect(parcelaDe(depois, a)?.contaPrevistaId).toBe(cena.ref.contaId);
  });

  it('E4 (D55 i): a edição antecipa o vencimento de P1 → 200 e a data programada fica', async () => {
    const cena = await cenaT1();
    const { a, b, c } = idsDoT1(cena.t);
    await agendarNaCena(cena, a, { dataProgramada: FUTURO });

    const depois = await editarOk(
      cena,
      {
        parcelamento: manual(
          parcela('33.33', '2027-01-05', a),
          parcela('33.33', '2027-02-10', b),
          parcela('33.34', '2027-03-10', c),
        ),
      },
      naVersao(cena.t, 2),
    );

    expect(parcelaDe(depois, a)).toMatchObject({ vencimento: '2027-01-05', dataProgramada: FUTURO });
  });

  it('E5 (D55 i): partes_iguais 3 → 5 com P2 agendada → a data programada segue o id reaproveitado', async () => {
    const cena = await cenaT1();
    const { b } = idsDoT1(cena.t);
    await agendarNaCena(cena, b, { dataProgramada: FUTURO });

    const depois = await editarOk(cena, { parcelamento: iguais('100.00', 5) }, naVersao(cena.t, 2));

    const comData = depois.parcelas.filter((p) => p.dataProgramada !== null).map((p) => [p.id, p.status]);
    expect(comData).toEqual([[b, 'aberta']]);
    expect(parcelaDe(depois, b)?.dataProgramada).toBe(FUTURO);
  });
});

describe('Corridas pela rota (D55 g)', () => {
  it('dois agendamentos simultâneos da mesma parcela com a mesma versão → um 200 e um 409', async () => {
    const cena = await cenaT1();
    const { a } = idsDoT1(cena.t);
    const pedido = (dataProgramada: string): ReturnType<typeof patchAgendamento> =>
      patchAgendamento(cena.app, cena.ref.sessao, { id: a, corpo: { versao: 1, dataProgramada } });

    const respostas = await Promise.all([pedido('2099-01-05'), pedido('2099-02-05')]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    const perdedora = respostas.find((r) => r.status === 409);
    expect(perdedora === undefined ? null : recusaDe(perdedora)).toEqual({
      status: 409,
      codigo: 'estado_alterado',
      detalhes: { versao: 2 },
    });
    const vencedora = ParcelaResposta.parse(respostas.find((r) => r.status === 200)?.body).dados;
    expect(await gravadaDa(a)).toEqual({
      parcela_versao: 2,
      titulo_versao: 2,
      data_programada: vencedora.dataProgramada,
      conta_prevista_id: null,
    });
    expect(await auditoriasDaParcela(a)).toHaveLength(1);
  });

  it('duas parcelas do mesmo título ao mesmo tempo → ambas 200, sem deadlock; título +2', async () => {
    const cena = await cenaT1();
    const { a, b } = idsDoT1(cena.t);
    const pedido = (id: string): ReturnType<typeof patchAgendamento> =>
      patchAgendamento(cena.app, cena.ref.sessao, { id, corpo: { versao: 1, dataProgramada: FUTURO } });

    const respostas = await Promise.all([pedido(a), pedido(b)]);

    expect(respostas.map((r) => r.status)).toEqual([200, 200]);
    expect([await gravadaDa(a), await gravadaDa(b)]).toEqual([
      { parcela_versao: 2, titulo_versao: 3, data_programada: FUTURO, conta_prevista_id: null },
      { parcela_versao: 2, titulo_versao: 3, data_programada: FUTURO, conta_prevista_id: null },
    ]);
  });

  it.each([1, 2, 3])(
    'agendamento × edição do título ao mesmo tempo (rodada %i) → sem deadlock nem 5xx; estado consistente',
    async () => {
      const cena = await cenaT1();
      const { a } = idsDoT1(cena.t);
      const { contaId } = cena.ref;

      const [agendamento, edicao] = await Promise.all([
        patchAgendamento(cena.app, cena.ref.sessao, { id: a, corpo: { versao: 1, dataProgramada: FUTURO } }),
        editar(cena.app, cena.ref.sessao, { id: cena.t.id, corpo: { versao: 1, contaPrevistaId: contaId } }),
      ]);

      const status = [agendamento.status, edicao.status];
      expect(
        status.every((s) => s === 200 || s === 409),
        JSON.stringify(status),
      ).toBe(true);
      expect(status).toContain(200);
      const vencidas = status.filter((s) => s === 200).length;
      const gravada = await gravadaDa(a);
      expect(gravada.titulo_versao).toBe(1 + vencidas);
      expect(gravada.data_programada).toBe(agendamento.status === 200 ? FUTURO : null);
      expect(gravada.conta_prevista_id).toBe(edicao.status === 200 ? contaId : null);
    },
  );
});

const ListaResposta = z
  .object({
    dados: z.array(ParcelaDaAgendaSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();

async function agendaPelaRota(
  cena: CenaComTitulo,
  sessao: SessaoWeb,
  consulta: string,
): Promise<z.infer<typeof ListaResposta>['dados']> {
  const resposta = await request(cena.app)
    .get(`${ROTA_DAS_PARCELAS}?${consulta}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return ListaResposta.parse(resposta.body).dados;
}

/** Título de uma parcela gravado direto (dono) na empresa da cena; devolve o id da parcela. */
async function parcelaDireta(
  cena: CenaComTitulo,
  dados: { readonly tipo?: 'pagar' | 'receber'; readonly status?: string; readonly pessoaId?: string },
): Promise<{ readonly tituloId: string; readonly id: string }> {
  const organizacaoId = cena.ref.empresa;
  const tituloId = await inserirTitulo({
    organizacaoId,
    pessoaId: dados.pessoaId ?? cena.ref.pessoaId,
    criadoPor: cena.ref.usuarioId,
    tipo: dados.tipo ?? 'pagar',
    status: dados.status === 'aguardando_aprovacao' ? 'aguardando_aprovacao' : 'aberto',
  });
  const id = await inserirParcela({ organizacaoId, tituloId, vencimento: '2027-03-15' });
  if (dados.status === 'rejeitado') await levarTituloA(tituloId, 'rejeitado');
  return { tituloId, id };
}

describe('Pela rota: A19, A24 e A25 (D55 b, d, j)', () => {
  it.each(['aguardando_aprovacao', 'rejeitado'] as const)(
    'A19 (D55 b, P-39): título %s → 200 e o status do título não muda',
    async (status) => {
      const cena = await cenaT1();
      const { tituloId, id } = await parcelaDireta(cena, { status });

      const resposta = await patchAgendamento(cena.app, cena.ref.sessao, {
        id,
        corpo: { versao: 1, dataProgramada: FUTURO },
      });

      expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
      expect(ParcelaResposta.parse(resposta.body).dados.dataProgramada).toBe(FUTURO);
      const { rows } = await dono.query<{ status: string }>(`select status from titulos where id = $1`, [
        tituloId,
      ]);
      expect(rows[0]?.status).toBe(status);
    },
  );

  it('A24 (D55 d): pagar com conta gateway e receber com conta aplicação → 200', async () => {
    const cena = await cenaT1();
    const organizacaoId = cena.ref.empresa;
    const gateway = await inserirConta({ organizacaoId, tipo: 'gateway' });
    const aplicacao = await inserirConta({ organizacaoId, tipo: 'aplicacao' });
    const pessoaId = await inserirPessoa({ organizacaoId, ehCliente: true, ehFornecedor: false });
    const receber = await parcelaDireta(cena, { tipo: 'receber', pessoaId });
    const pagar = cena.t.parcelas[0]?.id ?? '';
    const casos = [
      [pagar, gateway],
      [receber.id, aplicacao],
    ] as const;

    for (const [id, contaPrevistaId] of casos) {
      const resposta = await patchAgendamento(cena.app, cena.ref.sessao, {
        id,
        corpo: { versao: 1, contaPrevistaId },
      });
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
      expect(ParcelaResposta.parse(resposta.body).dados.contaPrevistaId).toBe(contaPrevistaId);
    }
  });

  it('A25 (D55 j): GET /parcelas: operador e aberta → [agendar]; leitura → []; liquidada → []', async () => {
    const cena = await cenaT1();
    const { a, c } = idsDoT1(cena.t);
    await baixarParcela(c, '33.34');
    const operador = await entrar(
      cena.app,
      (await criarMembro(cena.ref.empresa, { papel: 'operador' })).email,
    );
    const leitura = await entrar(cena.app, (await criarMembro(cena.ref.empresa, { papel: 'leitura' })).email);
    const acoes = async (sessao: SessaoWeb): Promise<Record<string, readonly string[]>> =>
      Object.fromEntries(
        (await agendaPelaRota(cena, sessao, 'situacao=todas'))
          .filter((p) => p.id === a || p.id === c)
          .map((p) => [p.id === a ? 'aberta' : 'liquidada', p.acoesPermitidas]),
      );

    expect(await acoes(operador)).toEqual({ aberta: ['agendar'], liquidada: [] });
    expect(await acoes(leitura)).toEqual({ aberta: [], liquidada: [] });
  });
});
