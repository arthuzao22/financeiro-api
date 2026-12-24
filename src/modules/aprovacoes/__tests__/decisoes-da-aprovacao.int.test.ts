// S5.5b · POST /aprovacoes/:id/aprovar e /rejeitar pela rota (RN-08, RN-09, RN-12, RN-17, RN-18; D60, D61):
// os níveis até o título abrir, a rejeição, a justificativa, o contrato, as recusas de acesso e de corpo, a
// idempotência e o limite. Segregação e assinatura vencida: decisoes-da-aprovacao-segregacao.
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { exigirLiberadoParaBaixa } from '../../../domain/titulos/liberado-para-baixa.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarAssinatura, encerrarTudo, erroSemRequestId } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { lancarOk } from '../../titulos/__tests__/apoio-de-alcada.js';
import { auditoriasCompletas } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import { recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import {
  aprovar,
  aprovarNa,
  decisoesDa,
  editado,
  mesa,
  MOTIVO,
  nasDuas,
  nenhumaDas,
  novaPessoa,
  ok,
  pendente,
  postarAprovar,
  postarRejeitar,
  recusada,
  rejeitar,
  retratoDo,
  tituloAgora,
} from './apoio-de-decisoes.js';
import { FANTASMA } from './apoio-de-regras.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** As auditorias depois das primeiras `quantas`, todas do mesmo COMMIT. */
async function auditadasDesde(t: { readonly id: string }, quantas: number): Promise<object[]> {
  const novas = (await auditoriasCompletas(t.id)).slice(quantas);
  expect(new Set(novas.map((r) => r.transacao)).size).toBe(1);
  return novas.map(({ acao, usuario_id: por, antes, depois }) => ({ acao, por, antes, depois }));
}

describe('Aprovar (RN-09)', () => {
  it('um nível: solicitação aprovada e título aberto, com aprovado_em do servidor', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);
    const inicio = Date.now();

    const dto = await ok(aprovar(m, id, m.ana));

    expect(dto).toEqual({
      id,
      versao: 2,
      status: 'aprovada',
      motivo: 'criacao',
      regra: m.regra,
      nivelAtual: 1,
      quantidadeDeNiveis: 1,
      abertaEm: dto.abertaEm,
      titulo: {
        id: t.id,
        descricao: t.descricao,
        status: 'aberto',
        pessoa: { id: m.ref.pessoaId, nome: 'Fornecedor X' },
        valorTotal: '9000.00',
        primeiroVencimento: '2027-03-10',
      },
      excesso: null,
      acoesPermitidas: [],
    });
    const depois = await tituloAgora(m, t.id);
    expect(depois).toMatchObject({ status: 'aberto', versao: 2, aprovacao: { situacao: 'aprovada' } });
    const aprovadoEm = Date.parse(depois.aprovadoEm ?? '');
    expect(aprovadoEm).toBeGreaterThanOrEqual(inicio);
    expect(aprovadoEm).toBeLessThanOrEqual(Date.now());
    const daAna = { nivel: 1, por: m.ana.usuarioId, decisao: 'aprovar', justificativa: null };
    expect(await decisoesDa(id)).toEqual([daAna]);
  });

  it('RN-18: audita a solicitação e o título, em nome de quem decidiu, no mesmo COMMIT', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);
    const jaAuditadas = (await auditoriasCompletas(t.id)).length;

    await ok(aprovar(m, id, m.ana));

    const { aprovadoEm } = await tituloAgora(m, t.id);
    const por = m.ana.usuarioId;
    const auditadas = await auditadasDesde(t, jaAuditadas);
    expect(auditadas).toHaveLength(2);
    expect(auditadas).toMatchObject([
      {
        acao: 'aprovacao.aprovar',
        por,
        antes: { status: 'pendente', versao: 1 },
        depois: { status: 'aprovada', versao: 2, origem: 'painel' },
      },
      {
        acao: 'titulo.aprovar',
        por,
        antes: { status: 'aguardando_aprovacao', versao: 1 },
        depois: { status: 'aberto', versao: 2, origem: 'sistema', aprovado_em: aprovadoEm },
      },
    ]);
  });

  it('dois níveis: o 1º só avança e o título segue aguardando; o 2º abre', async () => {
    const m = await mesa([[['ana', 'davi']], [['bia', 'davi']]]);
    const { t, id } = await pendente(m);
    const jaAuditadas = (await auditoriasCompletas(t.id)).length;

    const primeiro = await ok(aprovar(m, id, m.ana));
    expect(primeiro).toMatchObject({ status: 'pendente', versao: 2, nivelAtual: 2, acoesPermitidas: [] });
    const aguardando = { status: 'aguardando_aprovacao', aprovadoEm: null, versao: 1 };
    expect(await tituloAgora(m, t.id)).toMatchObject(aguardando);
    expect(await auditadasDesde(t, jaAuditadas)).toMatchObject([
      { acao: 'aprovacao.avancar_nivel', por: m.ana.usuarioId, depois: { nivel_atual: 2, versao: 2 } },
    ]);

    const segundo = await ok(aprovarNa(m, 2, { id, por: m.bia }));
    expect(segundo).toMatchObject({ status: 'aprovada', versao: 3, titulo: { status: 'aberto' } });
    expect((await decisoesDa(id)).map((d) => [d.nivel, d.por])).toEqual([
      [1, m.ana.usuarioId],
      [2, m.bia.usuarioId],
    ]);
  });

  it('nível que pede 2: a primeira só registra, e a segunda abre', async () => {
    const m = await mesa([[['ana', 'bia', 'davi'], 2]]);
    const { t, id } = await pendente(m);

    const primeira = await ok(aprovar(m, id, m.ana));
    expect(primeira).toMatchObject({ status: 'pendente', versao: 2, nivelAtual: 1, acoesPermitidas: [] });
    expect((await tituloAgora(m, t.id)).status).toBe('aguardando_aprovacao');

    await ok(aprovarNa(m, 2, { id, por: m.davi }));
    expect((await tituloAgora(m, t.id)).status).toBe('aberto');
  });
});

describe('Depois de aprovado', () => {
  // A rota da baixa é da S6; ela chama este mesmo bloqueio do domínio.
  it.each([
    ['aprovar', aprovar, true],
    ['rejeitar', rejeitar, false],
  ] as const)('RN-09: aguardando não aceita baixa; só fica liberado se aprovado (%s)', async (...caso) => {
    const [, decidir, liberado] = caso;
    const m = await mesa();
    const { t, id } = await pendente(m);
    const aceitaBaixa = (status: typeof t.status): boolean => {
      try {
        exigirLiberadoParaBaixa(status);
        return true;
      } catch {
        return false;
      }
    };

    const antes = aceitaBaixa(t.status);
    await ok(decidir(m, id, m.ana));

    expect([antes, aceitaBaixa((await tituloAgora(m, t.id)).status)]).toEqual([false, liberado]);
  });

  it('RN-10: a edição sensível reabre a aprovação; a solicitação antiga não serve e Ana decide a nova', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);
    await ok(aprovar(m, id, m.ana));

    const nova = await editado(m, await tituloAgora(m, t.id), m.bia);
    expect(nova.t.aprovadoEm).toBeNull();
    const naAntiga = await recusada(t, async () => aprovarNa(m, 2, { id, por: m.ana }));

    expect(naAntiga).toMatchObject({ status: 409, codigo: 'transicao_invalida' });
    const dto = await ok(aprovar(m, nova.id, m.ana));
    expect(dto).toMatchObject({ motivo: 'alteracao', status: 'aprovada', titulo: { status: 'aberto' } });
  });
});

describe('Rejeitar (RN-12)', () => {
  it('uma rejeição encerra, mesmo com outra aprovação no nível → título rejeitado, com o motivo', async () => {
    const m = await mesa([[['ana', 'bia'], 2], [['davi']]]);
    const { t, id } = await pendente(m);
    await ok(aprovar(m, id, m.ana));
    const jaAuditadas = (await auditoriasCompletas(t.id)).length;

    const corpo = { versao: 2, justificativa: `  ${MOTIVO}  ` };
    const dto = await ok(postarRejeitar(m, { id, por: m.bia, corpo }));

    expect(dto).toMatchObject({ status: 'rejeitada', versao: 3, titulo: { status: 'rejeitado' } });
    expect(dto.acoesPermitidas).toEqual([]);
    expect(await tituloAgora(m, t.id)).toMatchObject({ status: 'rejeitado', aprovadoEm: null, versao: 2 });
    const por = m.bia.usuarioId;
    expect(await decisoesDa(id)).toEqual([
      { nivel: 1, por: m.ana.usuarioId, decisao: 'aprovar', justificativa: null },
      { nivel: 1, por, decisao: 'rejeitar', justificativa: MOTIVO },
    ]);
    expect(await auditadasDesde(t, jaAuditadas)).toMatchObject([
      { acao: 'aprovacao.rejeitar', por, depois: { status: 'rejeitada', justificativa: MOTIVO } },
      { acao: 'titulo.rejeitar', por, depois: { status: 'rejeitado', justificativa: MOTIVO } },
    ]);
  });

  it.each<[string, string | undefined, number, string]>([
    ['ausente', undefined, 422, 'justificativa_obrigatoria'],
    ['vazia', '', 422, 'justificativa_obrigatoria'],
    ['só espaços', ' '.repeat(12), 422, 'justificativa_obrigatoria'],
    ['de 9 caracteres com espaços em volta', `  ${'x'.repeat(9)}  `, 422, 'justificativa_obrigatoria'],
    ['de 501 caracteres', 'x'.repeat(501), 400, 'validacao'],
  ])('RN-17: justificativa %s → recusada, nada gravado', async (...caso) => {
    const [, justificativa, status, codigo] = caso;
    const m = await mesa();
    const { t, id } = await pendente(m);

    const corpo = { versao: 1, justificativa };
    const erro = await recusada(t, async () => postarRejeitar(m, { id, por: m.ana, corpo }));

    expect(erro).toMatchObject({ status, codigo });
  });

  it.each([10, 500])('RN-17: justificativa de %i caracteres é aceita', async (tamanho) => {
    const m = await mesa();
    const { id } = await pendente(m);
    const justificativa = 'x'.repeat(tamanho);

    await ok(postarRejeitar(m, { id, por: m.ana, corpo: { versao: 1, justificativa } }));

    expect((await decisoesDa(id))[0]?.justificativa).toBe(justificativa);
  });
});

describe('Versão e estado, antes de tudo (D61)', () => {
  it('versão errada → 409 com a atual, antes da segregação e da justificativa', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);
    const corpo = { versao: 2 };

    const doCriador = await recusada(t, async () => postarAprovar(m, { id, por: m.caio, corpo }));
    const semMotivo = await recusada(t, async () => postarRejeitar(m, { id, por: m.ana, corpo }));

    const esperada = { status: 409, codigo: 'estado_alterado', detalhes: { versao: 1 } };
    expect([doCriador, semMotivo]).toEqual([esperada, esperada]);
  });

  it('encerrada: versão velha → estado_alterado; versão certa → transicao_invalida, antes da segregação', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);
    await ok(aprovar(m, id, m.ana));

    const naVelha = await recusada(t, async () => aprovar(m, id, m.bia));
    const naCerta = await recusada(t, async () => aprovarNa(m, 2, { id, por: m.caio }));

    expect(naVelha).toEqual({ status: 409, codigo: 'estado_alterado', detalhes: { versao: 2 } });
    expect(naCerta).toMatchObject({ status: 409, codigo: 'transicao_invalida' });
  });
});

describe('Acesso', () => {
  it('sem titulos.aprovar (papel ou permissão negada) → 403 sem_permissao', async () => {
    const m = await mesa();
    const p = await pendente(m);
    const operador = await novaPessoa(m, { papel: 'operador' });
    const comNegada = await novaPessoa(m, { negadas: ['titulos.aprovar'] });

    for (const pessoa of [operador, comNegada]) {
      expect(await nenhumaDas(m, p, pessoa)).toEqual(nasDuas('403 sem_permissao'));
    }
  });

  it('sem o módulo e sem pendente → 403 modulo_inativo', async () => {
    const m = await mesa();
    const p = await pendente(m);
    await ok(aprovar(m, p.id, m.ana));
    await encerrarAssinatura(m.assinaturaId);

    expect(await nenhumaDas(m, p, m.bia)).toEqual(nasDuas('403 modulo_inativo'));
  });

  it('de outra empresa → 404 idêntico ao de id inexistente e ao do id do título', async () => {
    const [m, outra] = [await mesa(), await mesa()];
    const p = await pendente(m);
    const antes = await retratoDo(p.t.id);

    for (const decidir of [aprovar, rejeitar]) {
      const deOutra = await decidir(outra, p.id, outra.ana);
      const inexistente = await decidir(outra, FANTASMA, outra.ana);
      const doTitulo = await decidir(m, p.t.id, m.ana);
      expect([deOutra, inexistente, doTitulo].map((r) => r.status)).toEqual([404, 404, 404]);
      expect(erroSemRequestId(deOutra)).toEqual(erroSemRequestId(inexistente));
      expect(erroSemRequestId(doTitulo)).toEqual(erroSemRequestId(inexistente));
    }
    expect(await retratoDo(p.t.id)).toEqual(antes);
  });

  it.each(['aprovar', 'rejeitar'])('%s sem sessão → 401; sem o token CSRF → 403', async (acao) => {
    const m = await mesa();
    const { t, id } = await pendente(m);
    const corpo = { versao: 1, ...(acao === 'rejeitar' && { justificativa: MOTIVO }) };
    const pedir = (): request.Test =>
      request(m.app).post(`/api/v1/aprovacoes/${id}/${acao}`).set('Idempotency-Key', novaChave('ap'));

    const semSessao = await recusada(t, async (): Promise<Response> => pedir().send(corpo));
    const cookie = `sid=${m.ana.sessao.sid}`;
    const semCsrf = await recusada(t, async (): Promise<Response> =>
      pedir().set('Cookie', cookie).send(corpo),
    );

    expect([semSessao.status, semCsrf.status]).toEqual([401, 403]);
  });
});

describe('Corpo inválido → 400, sem efeito', () => {
  it.each<[string, object]>([
    ['justificativa', { versao: 1, justificativa: MOTIVO }],
    ['aprovadoEm', { versao: 1, aprovadoEm: '2026-01-01T00:00:00.000Z' }],
    ['nível', { versao: 1, nivel: 2 }],
    ['empresa', { versao: 1, organizacaoId: FANTASMA }],
    ['quem decide', { versao: 1, usuarioId: FANTASMA }],
    ['sem versão', {}],
    ['versão zero', { versao: 0 }],
    ['versão em texto', { versao: '1' }],
  ])('aprovar com %s', async (_caso, corpo) => {
    const m = await mesa();
    const { t, id } = await pendente(m);

    const erro = await recusada(t, async () => postarAprovar(m, { id, por: m.ana, corpo }));

    expect(erro).toMatchObject({ status: 400, codigo: 'validacao' });
  });

  it.each<[string, object]>([
    ['campo a mais', { versao: 1, justificativa: MOTIVO, usuarioId: FANTASMA }],
    ['sem versão', { justificativa: MOTIVO }],
    ['justificativa que não é texto', { versao: 1, justificativa: 12345678901 }],
    ['caractere de controle', { versao: 1, justificativa: 'Motivo\tcom tabulação' }],
  ])('rejeitar com %s', async (_caso, corpo) => {
    const m = await mesa();
    const { t, id } = await pendente(m);

    const erro = await recusada(t, async () => postarRejeitar(m, { id, por: m.ana, corpo }));

    expect(erro).toMatchObject({ status: 400, codigo: 'validacao' });
  });

  it('id que não é UUID', async () => {
    const m = await mesa();
    const p = await pendente(m);

    expect(await nenhumaDas(m, { ...p, id: 'nao-e-uuid' }, m.ana)).toEqual(nasDuas('400 validacao'));
  });
});

describe('Idempotency-Key (RN-18)', () => {
  it('repetir devolve o mesmo 200 sem segunda decisão; com outro corpo ou na outra rota → 409', async () => {
    const m = await mesa([[['ana', 'bia'], 2]]);
    const { t, id } = await pendente(m);
    const pedido = { id, por: m.ana, corpo: { versao: 1 }, chave: novaChave('aprovacoes') };

    const primeira = await postarAprovar(m, pedido);
    const gravado = await retratoDo(t.id);
    const repetida = await postarAprovar(m, pedido);
    const outroCorpo = await postarAprovar(m, { ...pedido, corpo: { versao: 2 } });
    const outraRota = await postarRejeitar(m, { ...pedido, corpo: { versao: 2, justificativa: MOTIVO } });

    expect([primeira.status, repetida.status]).toEqual([200, 200]);
    expect(repetida.body).toEqual(primeira.body);
    for (const conflito of [outroCorpo, outraRota]) {
      expect(recusaDe(conflito)).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    }
    expect(await retratoDo(t.id)).toEqual(gravado);
  });

  it('sem chave válida → 400 idempotency_key_obrigatoria', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);
    const pedido = { id, por: m.ana, corpo: { versao: 1 }, chave: 'x' };

    const erro = await recusada(t, async () => postarAprovar(m, pedido));

    expect(erro).toMatchObject({ status: 400, codigo: 'idempotency_key_obrigatoria' });
  });
});

describe('Limite de decisões', () => {
  it('a 31ª no minuto → 429 sem efeito; outra pessoa decide e quem estourou ainda lança título', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);
    const velha = { id, por: m.caio, corpo: { versao: 9 } };
    for (let i = 0; i < 30; i += 1) expect((await postarAprovar(m, velha)).status).toBe(409);

    const estourou = await recusada(t, async () => postarAprovar(m, velha));

    expect(estourou).toMatchObject({ status: 429, codigo: 'limite_excedido' });
    await ok(aprovar(m, id, m.ana));
    await lancarOk(m, '10.00');
  });
});
