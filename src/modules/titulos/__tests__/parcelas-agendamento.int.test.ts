// S4.6 · PATCH /parcelas/:id/agendamento (D55) no Postgres real. Cenários do finance-analyst
// (hoje qua 10/03/2027 em São Paulo; T1 a pagar R$ 1.000,00 em 3; contas C1 a C4) pelo service com
// o relógio fixo, e pela rota o acesso, a validação, a idempotência e a edição do título depois do
// agendamento (E1). A conta pura fica em `src/domain/titulos/__tests__/agendamento-da-parcela.test.ts`.
import { afterAll, describe, expect, it } from 'vitest';
import { cancelarTitulo, baixarParcela } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, entrar } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { ParcelaDaAgendaSchema } from '../openapi/titulos.respostas.js';
import {
  agendar,
  auditoriasDaParcela,
  cenaDoAgendamento,
  gravadaDa,
  HOJE,
  ParcelaResposta,
  patchAgendamento,
  saldoDa,
} from './apoio-de-agendamento.js';
import { empresaDeConsulta, gravarTitulo, todasAsParcelas, totaisEm } from './apoio-de-consultas.js';
import { cenaT1, editar, gravadoDo, recusaDe } from './apoio-de-edicao.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Data programada bem no futuro (a rota usa o relógio real). */
const FUTURO = '2099-01-05';

describe('Agendar pelo service (D55, cenários A)', () => {
  it('A1, F1, F2 (RN-01, RN-03, RN-18): agenda P1 em 12/03 na C2; versões +1; uma auditoria; saldos e totais iguais', async () => {
    const { e, tituloId, p, c } = await cenaDoAgendamento();
    const totaisAntes = await totaisEm({ e, agora: HOJE });

    const dto = await agendar(e, {
      id: p[0],
      corpo: { versao: 1, dataProgramada: '2027-03-12', contaPrevistaId: c.C2 },
    });

    expect(ParcelaDaAgendaSchema.strict().parse(dto)).toMatchObject({
      id: p[0],
      valor: '333.33',
      dataProgramada: '2027-03-12',
      dataPrevista: '2027-03-12',
      contaPrevistaId: c.C2,
      vencida: false,
      versao: 2,
      acoesPermitidas: ['agendar', 'baixar'],
    });
    expect(await gravadaDa(p[0])).toEqual({
      parcela_versao: 2,
      titulo_versao: 2,
      data_programada: '2027-03-12',
      conta_prevista_id: c.C2,
    });
    expect(await auditoriasDaParcela(p[0])).toEqual([
      {
        acao: 'parcela.agendar',
        usuario_id: e.usuarioId,
        antes: { dataProgramada: null, contaPrevistaId: null, versao: 1 },
        depois: { dataProgramada: '2027-03-12', contaPrevistaId: c.C2, versao: 2, tituloId },
      },
    ]);
    expect([await saldoDa(c.C1), await saldoDa(c.C2)]).toEqual(['5000.00', '1500.00']);
    expect(await totaisEm({ e, agora: HOJE })).toEqual(totaisAntes);
  });

  it('A3 (D55 c): data antes de hoje → 422 data_programada_invalida (detalhes.hoje) e nada gravado', async () => {
    const { e, p } = await cenaDoAgendamento();

    await expect(
      agendar(e, { id: p[0], corpo: { versao: 1, dataProgramada: '2027-03-09' } }),
    ).rejects.toMatchObject({
      codigo: 'data_programada_invalida',
      detalhes: { hoje: '2027-03-10' },
    });
    expect(await gravadaDa(p[0])).toMatchObject({
      parcela_versao: 1,
      titulo_versao: 1,
      data_programada: null,
    });
    expect(await auditoriasDaParcela(p[0])).toEqual([]);
  });

  it.each([
    ['10/03 23:30 em SP (2027-03-11T02:30Z) → hoje 10/03: aceita', '2027-03-11T02:30:00Z', true],
    ['11/03 00:30 em SP (2027-03-11T03:30Z) → hoje 11/03: recusa', '2027-03-11T03:30:00Z', false],
  ])('A4 fuso da empresa: %s', async (_caso, agora, aceita) => {
    const { e, p } = await cenaDoAgendamento();
    const pedido = agendar(e, { id: p[0], corpo: { versao: 1, dataProgramada: '2027-03-10' }, agora });

    if (aceita) await expect(pedido).resolves.toMatchObject({ dataProgramada: '2027-03-10' });
    else await expect(pedido).rejects.toMatchObject({ codigo: 'data_programada_invalida' });
  });

  it('A7: desagendar mantém a conta; dataPrevista volta ao vencimento; auditoria só da data', async () => {
    const { e, tituloId, p, c } = await cenaDoAgendamento();
    await agendar(e, { id: p[0], corpo: { versao: 1, dataProgramada: '2027-03-12', contaPrevistaId: c.C2 } });

    const dto = await agendar(e, { id: p[0], corpo: { versao: 2, dataProgramada: null } });

    expect(dto).toMatchObject({
      dataProgramada: null,
      dataPrevista: '2027-03-15',
      contaPrevistaId: c.C2,
      versao: 3,
    });
    expect((await auditoriasDaParcela(p[0]))[1]).toMatchObject({
      antes: { dataProgramada: '2027-03-12', versao: 2 },
      depois: { dataProgramada: null, versao: 3, tituloId },
    });
    expect(await gravadaDa(p[0])).toMatchObject({ titulo_versao: 3 });
  });

  it('A11, A12 (D55 d): conta inativa → conta_inativa; de outra empresa → conta_inexistente', async () => {
    const { e, p, c } = await cenaDoAgendamento();

    await expect(agendar(e, { id: p[0], corpo: { versao: 1, contaPrevistaId: c.C3 } })).rejects.toMatchObject(
      {
        codigo: 'conta_inativa',
        detalhes: { contaPrevistaId: c.C3 },
      },
    );
    await expect(agendar(e, { id: p[0], corpo: { versao: 1, contaPrevistaId: c.C4 } })).rejects.toMatchObject(
      {
        codigo: 'conta_inexistente',
        detalhes: { contaPrevistaId: c.C4 },
      },
    );
    expect(await gravadaDa(p[0])).toMatchObject({ parcela_versao: 1, conta_prevista_id: null });
  });

  it('A14 (D55 e): sem mudança → 200 sem auditoria e sem subir versões', async () => {
    const { e, p, c } = await cenaDoAgendamento();
    await agendar(e, { id: p[0], corpo: { versao: 1, dataProgramada: '2027-03-12', contaPrevistaId: c.C2 } });

    const dto = await agendar(e, {
      id: p[0],
      corpo: { versao: 2, dataProgramada: '2027-03-12', contaPrevistaId: c.C2 },
    });

    expect(dto.versao).toBe(2);
    expect(await gravadaDa(p[0])).toMatchObject({ parcela_versao: 2, titulo_versao: 2 });
    expect(await auditoriasDaParcela(p[0])).toHaveLength(1);
  });

  it('A16 (D55 g): versão antiga da parcela → 409 estado_alterado com detalhes.versao', async () => {
    const { e, p } = await cenaDoAgendamento();

    await expect(
      agendar(e, { id: p[1], corpo: { versao: 2, dataProgramada: '2027-03-12' } }),
    ).rejects.toMatchObject({
      codigo: 'estado_alterado',
      detalhes: { versao: 1 },
    });
  });

  it('A17: parcela parcial agenda; saldo 600,00 na resposta', async () => {
    const e = await empresaDeConsulta();
    const t = await gravarTitulo(e, { parcelas: [{ valor: '1000.00', vencimento: '2027-03-15' }] });
    const id = t.parcelas[0] ?? '';
    await baixarParcela(id, '400.00');
    const versao = (await gravadaDa(id)).parcela_versao;

    const dto = await agendar(e, { id, corpo: { versao, dataProgramada: '2027-03-12' } });

    expect(dto).toMatchObject({ status: 'parcial', saldo: '600.00', dataProgramada: '2027-03-12' });
  });

  it('A18 (D55 b): liquidada, cancelada e título cancelado → 422 parcela_nao_agendavel', async () => {
    const e = await empresaDeConsulta();
    const liquidado = await gravarTitulo(e, {
      status: 'liquidado',
      parcelas: [{ valor: '10.00', vencimento: '2027-03-15', baixado: '10.00' }],
    });
    const cancelado = await gravarTitulo(e, { parcelas: [{ valor: '10.00', vencimento: '2027-03-15' }] });
    await cancelarTitulo(cancelado.id);
    const casos = [
      [liquidado.parcelas[0] ?? '', { statusDaParcela: 'liquidada', statusDoTitulo: 'liquidado' }],
      [cancelado.parcelas[0] ?? '', { statusDaParcela: 'cancelada', statusDoTitulo: 'cancelado' }],
    ] as const;

    for (const [id, detalhes] of casos) {
      const versao = (await gravadaDa(id)).parcela_versao;
      await expect(agendar(e, { id, corpo: { versao, dataProgramada: '2027-03-12' } })).rejects.toMatchObject(
        {
          codigo: 'parcela_nao_agendavel',
          detalhes,
        },
      );
    }
  });

  it('A21: parcela de outra empresa ou inexistente → 404 e nada muda', async () => {
    const a = await cenaDoAgendamento();
    const b = await cenaDoAgendamento();

    for (const id of [b.p[0], '0190a000-0000-7000-8000-00000000dead']) {
      await expect(
        agendar(a.e, { id, corpo: { versao: 1, dataProgramada: '2027-03-12' } }),
      ).rejects.toMatchObject({
        codigo: 'nao_encontrado',
      });
    }
    expect(await gravadaDa(b.p[0])).toMatchObject({ parcela_versao: 1, data_programada: null });
  });

  it('A6, J4/J5 (D55 h): vencida agendada para a semana fica em vencidas e semana, fora de hoje', async () => {
    const e = await empresaDeConsulta();
    const t = await gravarTitulo(e, { parcelas: [{ valor: '500.00', vencimento: '2027-03-05' }] });
    const id = t.parcelas[0] ?? '';
    await agendar(e, { id, corpo: { versao: 1, dataProgramada: '2027-03-12' } });
    const ids = async (janela: string): Promise<string[]> =>
      (await todasAsParcelas({ e, agora: HOJE }, { janela })).map((parcela) => parcela.id);

    expect([await ids('vencidas'), await ids('hoje'), await ids('semana')]).toEqual([[id], [], [id]]);
    await agendar(e, { id, corpo: { versao: 2, dataProgramada: '2027-03-10' } });
    expect([await ids('vencidas'), await ids('hoje'), await ids('semana')]).toEqual([[id], [id], [id]]);
  });
});

describe('PATCH /parcelas/:id/agendamento pela rota', () => {
  it('A22: operador agenda (200, acoesPermitidas, auditoria com o operador); aprovador e leitura → 403', async () => {
    const cena = await cenaT1();
    const id = cena.t.parcelas[0]?.id ?? '';
    const operador = await criarMembro(cena.ref.empresa, { papel: 'operador' });

    for (const papel of ['aprovador', 'leitura'] as const) {
      const membro = await criarMembro(cena.ref.empresa, { papel });
      const sessao = await entrar(cena.app, membro.email);
      const recusa = await patchAgendamento(cena.app, sessao, {
        id,
        corpo: { versao: 1, dataProgramada: FUTURO },
      });
      expect(recusaDe(recusa)).toMatchObject({ status: 403, codigo: 'sem_permissao' });
    }
    const sessao = await entrar(cena.app, operador.email);
    const ok = await patchAgendamento(cena.app, sessao, { id, corpo: { versao: 1, dataProgramada: FUTURO } });

    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ParcelaResposta.parse(ok.body).dados).toMatchObject({
      dataProgramada: FUTURO,
      acoesPermitidas: ['agendar'],
    });
    expect((await auditoriasDaParcela(id)).map((a) => a.usuario_id)).toEqual([operador.usuarioId]);
  });

  it('A15 (D55 a): só versao, vazio, campo extra e data inválida → 400 validacao, nada gravado', async () => {
    const cena = await cenaT1();
    const id = cena.t.parcelas[0]?.id ?? '';
    const antes = await gravadoDo(cena.t.id);
    const corpos = [
      { versao: 1 },
      {},
      { versao: 1, dataProgramada: FUTURO, valor: '1.00' },
      { versao: 1, dataProgramada: '2027-02-30' },
    ];

    for (const corpo of corpos) {
      const resposta = await patchAgendamento(cena.app, cena.ref.sessao, { id, corpo });
      expect([JSON.stringify(corpo), recusaDe(resposta).status, recusaDe(resposta).codigo]).toEqual([
        JSON.stringify(corpo),
        400,
        'validacao',
      ]);
    }
    expect(await gravadoDo(cena.t.id)).toEqual(antes);
  });

  it('A23: mesma Idempotency-Key → mesma resposta, uma gravação e uma auditoria; corpo diferente → 409', async () => {
    const cena = await cenaT1();
    const id = cena.t.parcelas[0]?.id ?? '';
    const chave = novaChave('parcelas');
    const corpo = { versao: 1, dataProgramada: FUTURO, contaPrevistaId: cena.ref.contaId };

    const primeira = await patchAgendamento(cena.app, cena.ref.sessao, { id, corpo, chave });
    const repetida = await patchAgendamento(cena.app, cena.ref.sessao, { id, corpo, chave });
    const outra = await patchAgendamento(cena.app, cena.ref.sessao, {
      id,
      corpo: { ...corpo, dataProgramada: null },
      chave,
    });

    expect(primeira.status, JSON.stringify(primeira.body)).toBe(200);
    expect(repetida.body).toEqual(primeira.body);
    expect(recusaDe(outra)).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    expect(await auditoriasDaParcela(id)).toHaveLength(1);
    expect(await gravadaDa(id)).toMatchObject({ parcela_versao: 2, titulo_versao: 2 });
  });

  it('E1 (D55 g): depois do agendamento, PATCH /titulos com a versão antiga → 409; a parcela mantém a conta', async () => {
    const cena = await cenaT1();
    const id = cena.t.parcelas[0]?.id ?? '';
    const { contaId } = cena.ref;
    const ok = await patchAgendamento(cena.app, cena.ref.sessao, {
      id,
      corpo: { versao: 1, contaPrevistaId: contaId },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);

    const edicao = await editar(cena.app, cena.ref.sessao, {
      id: cena.t.id,
      corpo: { versao: 1, contaPrevistaId: null },
    });

    expect(recusaDe(edicao)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect(await gravadaDa(id)).toMatchObject({ conta_prevista_id: contaId, titulo_versao: 2 });
  });
});
