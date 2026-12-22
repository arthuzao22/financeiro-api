// S5.5d (QA) · POST /titulos/:id/reaplicar-aprovacao no Postgres real (RN-08, RN-09, D61 g, D65 a, b): os
// cenários P01 a P24 do finance-analyst. Caio cria; Eva, administradora, reaplica, salvo indicação.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import {
  comNiveis,
  historicoDe,
  idsNaCentral,
  recusaDaCentral,
} from '../../aprovacoes/__tests__/apoio-da-central.js';
import {
  aprovar,
  aprovarNa,
  editado,
  type EmDecisao,
  type Mesa,
  mesa,
  nasDuas,
  nenhumaDas,
  novaPessoa,
  ok,
  pendente,
  type Pessoa,
  recusada,
  rejeitar,
  tituloAgora,
} from '../../aprovacoes/__tests__/apoio-de-decisoes.js';
import {
  enviar,
  mudarRegra,
  novaEva,
  reaplicar,
  resumoDo,
  semMudar,
  tituloDoReaplicar,
} from '../../aprovacoes/__tests__/apoio-de-lote.js';
import { dePessoas } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { encerrarAssinatura, encerrarTudo, erroSemRequestId } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { lancarOk, regraNa } from './apoio-de-alcada.js';
import { statusDe } from './apoio-de-corridas.js';
import { cancelarOk } from './apoio-de-cancelamento.js';
import { auditoriasCompletas, fotografar } from './apoio-de-edicao-com-alcada.js';
import { recusaDe } from './apoio-de-edicao.js';
import { tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

interface ComEva extends Mesa {
  readonly eva: Mesa['ana'];
}

/** R1 do parecer: N1 {Ana, Bia} e N2 {Davi}, salvo outros níveis. */
async function mesaComEva(...niveis: Parameters<typeof mesa>): Promise<ComEva> {
  const m = await mesa(...(niveis.length === 0 ? ([[[['ana', 'bia']], [['davi']]]] as const) : niveis));
  return { ...m, eva: await novaEva(m) };
}

interface Esperada {
  readonly regra?: { readonly id: string; readonly nome: string };
  readonly versao?: number;
  readonly por?: Pessoa;
}

/**
 * Reaplica e confere tudo: a anterior substituída com as decisões que tinha; a nova pendente, no nível 1,
 * sem decisões; o título igual (versão, editores); auditoria num COMMIT só. Devolve a solicitação nova.
 */
async function reaplicada(m: ComEva, p: EmDecisao, e: Esperada = {}): Promise<EmDecisao> {
  const { regra = m.regra, versao = 1, por = m.eva } = e;
  const antes = await fotografar(p.t.id);
  const auditadas = (await auditoriasCompletas(p.t.id)).length;

  const t = tituloDoReaplicar(await reaplicar(m, p, { por, versao }));

  const depois = await fotografar(p.t.id);
  const anterior = antes.solicitacoes.at(-1);
  const numero = antes.solicitacoes.length + 1;
  const nova = { numero, status: 'pendente', motivo: 'reaplicacao', nivel: 1, versao: 1, decisoes: 0 };
  expect(depois).toEqual({
    ...antes,
    solicitacoes: [
      ...antes.solicitacoes.slice(0, -1),
      { ...anterior, status: 'substituida', versao: versao + 1 },
      { ...nova, regra: regra.id },
    ],
  });
  expect(t).toMatchObject({
    status: 'aguardando_aprovacao',
    versao: antes.versao,
    aprovadoEm: null,
    aprovacao: { situacao: 'pendente', regra, nivelAtual: 1 },
  });
  expect(t).toEqual(await tituloAgoraPor(m, p.t.id, por));
  await conferirAuditoria(p, { auditadas, regra, por });
  const [atual] = await historicoDe(m, por, p.t.id);
  expect(atual).toMatchObject({ numero, status: 'pendente', motivo: 'reaplicacao', regra, decisoes: [] });
  return { t, id: atual?.id ?? '' };
}

async function tituloAgoraPor(m: Mesa, id: string, por: Pessoa): Promise<unknown> {
  return tituloAgora({ ...m, ref: { ...m.ref, sessao: por.sessao } }, id);
}

async function conferirAuditoria(
  p: EmDecisao,
  e: { readonly auditadas: number; readonly regra: { readonly id: string }; readonly por: Pessoa },
): Promise<void> {
  const novas = (await auditoriasCompletas(p.t.id)).slice(e.auditadas);
  expect(novas.map((r) => r.acao)).toEqual([
    'aprovacao.substituir',
    'aprovacao.abrir',
    'titulo.reaplicar_aprovacao',
  ]);
  expect(new Set(novas.map((r) => r.transacao)).size).toBe(1);
  expect(new Set(novas.map((r) => r.usuario_id))).toEqual(new Set([e.por.usuarioId]));
  expect(novas[2]?.antes).toMatchObject({ solicitacaoId: p.id });
  expect(novas[2]?.depois).toMatchObject({ regraId: e.regra.id });
}

/** A recusa "status código", provando que nada do título mudou. */
async function negada(m: Mesa, p: EmDecisao, e: { por: Pessoa; versao?: number }): Promise<string> {
  const { status, codigo } = await recusada(p.t, async () => reaplicar(m, p, e));
  return `${String(status)} ${codigo}`;
}

const desativarRegras = async (m: Mesa): Promise<unknown> =>
  dono.query('update regras_aprovacao set ativo = false where organizacao_id = $1', [m.ref.empresa]);

describe('A regra mudou', () => {
  it('P01 e P02: o mínimo sobe até o valor do título → reaplica; um centavo acima → sem regra', async () => {
    const m = await mesaComEva();
    const p = await pendente(m, '9000.00');
    statusDe(await mudarRegra(m, { valorMinimo: '9000.00' }), 200);
    const nova = await reaplicada(m, p);

    statusDe(await mudarRegra(m, { valorMinimo: '9000.01' }, 2), 200);
    expect(await negada(m, nova, { por: m.eva })).toBe('422 sem_regra_aplicavel');
  });

  it('P03: a regra passa a um nível só de Davi → ele aprova e o título abre', async () => {
    const m = await mesaComEva();
    const p = await pendente(m);
    statusDe(await mudarRegra(m, { niveis: [dePessoas([m.davi.usuarioId])] }), 200);

    const nova = await reaplicada(m, p);
    expect(nova.t.aprovacao).toMatchObject({ quantidadeDeNiveis: 1 });
    await ok(aprovar(m, nova.id, m.davi));

    const t = await tituloAgora(m, p.t.id);
    expect([t.status, t.aprovadoEm !== null]).toEqual(['aberto', true]);
  });

  it('P04: o mínimo do nível vai de 1 para 2 → a aprovação de Ana só conta', async () => {
    const m = await mesaComEva();
    const p = await pendente(m);
    const niveis = [dePessoas([m.ana.usuarioId, m.bia.usuarioId], 2), dePessoas([m.davi.usuarioId])];
    statusDe(await mudarRegra(m, { niveis }), 200);
    const nova = await reaplicada(m, p);
    expect(await ok(aprovar(m, nova.id, m.ana))).toMatchObject({ status: 'pendente', nivelAtual: 1 });
  });

  it('P05 e P06: sem reaplicar vale o retrato; reaplicada, só o aprovador novo decide e vê', async () => {
    const m = await mesaComEva();
    const p = await pendente(m);
    statusDe(await mudarRegra(m, { niveis: [dePessoas([m.eva.usuarioId])] }), 200);
    expect(await nenhumaDas(m, p, m.eva)).toEqual(nasDuas('403 aprovador_fora_do_nivel'));
    expect([await idsNaCentral(m, m.ana), await idsNaCentral(m, m.eva)]).toEqual([[p.id], []]);

    const nova = await reaplicada(m, p);

    expect(await nenhumaDas(m, nova, m.ana)).toEqual(nasDuas('403 aprovador_fora_do_nivel'));
    expect([await idsNaCentral(m, m.ana), await idsNaCentral(m, m.eva)]).toEqual([[], [nova.id]]);
    await ok(aprovar(m, nova.id, m.eva));
  });

  it('P07: apareceu uma regra mais restritiva → vale ela', async () => {
    const m = await mesaComEva();
    const p = await pendente(m);
    const niveis = [m.ana, m.bia, m.davi].map((q, i) => porPessoas(i + 1, 1, [q.usuarioId]));
    const { id, nome = '' } = await regraNa(m, { nome: 'R2', valorMinimo: '8000.00', niveis });
    const nova = await reaplicada(m, p, { regra: { id, nome } });
    expect(nova.t.aprovacao).toMatchObject({ quantidadeDeNiveis: 3 });
  });

  it('P08: a regra foi desativada e há outra mais leve → vale a leve', async () => {
    const m = await mesaComEva();
    const p = await pendente(m);
    const leve = await comNiveis(m, porPessoas(1, 1, [m.bia.usuarioId]));
    const nova = await reaplicada(m, p, { regra: leve.regra });
    await ok(aprovar(m, nova.id, m.bia));
    expect((await tituloAgora(m, p.t.id)).status).toBe('aberto');
  });

  it('P09: nenhuma regra ativa → 422 sem_regra_aplicavel; o título nunca abre por aqui (D65 a)', async () => {
    const m = await mesaComEva();
    const p = await pendente(m);
    await desativarRegras(m);
    expect(await negada(m, p, { por: m.eva })).toBe('422 sem_regra_aplicavel');
    expect(await resumoDo(p.t.id)).toEqual(['aguardando_aprovacao', 'pendente 1 0']);
    expect(await idsNaCentral(m, m.ana)).toEqual([p.id]);
  });
});

describe('Decisões já dadas', () => {
  it('P10: a regra é a mesma e ninguém decidiu → reaplica do mesmo jeito (D65 b)', async () => {
    const m = await mesaComEva();
    await reaplicada(m, await pendente(m));
  });

  it('P11 e P13: volta ao nível 1; a decisão de Ana fica no histórico e não conta', async () => {
    const m = await mesaComEva();
    const p = await pendente(m);
    await ok(aprovar(m, p.id, m.ana));

    const nova = await reaplicada(m, p, { versao: 2 });

    const historico = await historicoDe(m, m.ana, p.t.id);
    expect(historico.map((s) => [s.numero, s.status, s.nivelAtual, s.decisoes.length])).toEqual([
      [2, 'pendente', 1, 0],
      [1, 'substituida', 2, 1],
    ]);
    expect(historico[0]?.acoesPermitidas).toEqual(['aprovar', 'rejeitar']);
    const naAntiga = await recusada(p.t, async () => aprovarNa(m, 2, { id: p.id, por: m.davi }));
    expect(naAntiga).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect(await nenhumaDas(m, nova, m.davi)).toEqual(nasDuas('403 aprovador_fora_do_nivel'));
    await ok(aprovar(m, nova.id, m.ana));
    await ok(aprovarNa(m, 2, { id: nova.id, por: m.davi }));
  });

  it('P12: Ana gastou a vez no N1 e só ela está no N2 → reaplica, Bia aprova o N1 e Ana o N2', async () => {
    const m = await mesaComEva([[['ana', 'bia']], [['ana']]]);
    const p = await pendente(m);
    await ok(aprovar(m, p.id, m.ana));
    const travada = await recusada(p.t, async () => aprovarNa(m, 2, { id: p.id, por: m.ana }));
    expect(travada).toMatchObject({ status: 403, codigo: 'aprovador_ja_decidiu' });

    const nova = await reaplicada(m, p, { versao: 2 });
    await ok(aprovar(m, nova.id, m.bia));
    await ok(aprovarNa(m, 2, { id: nova.id, por: m.ana }));

    expect((await tituloAgora(m, p.t.id)).status).toBe('aberto');
  });
});

/** Título editado por Ana e depois por Bia, as duas únicas do nível. */
async function semQuemAprove(): Promise<{ readonly m: ComEva; readonly p: EmDecisao }> {
  const m = await mesaComEva([[['ana', 'bia']]]);
  const daAna = await editado(m, (await pendente(m)).t, m.ana);
  return { m, p: await editado(m, daAna.t, m.bia) };
}

describe('Impedidos (RN-08)', () => {
  it('P14: inclui Davi e reaplica → as editoras seguem impedidas; Davi aprova', async () => {
    const { m, p } = await semQuemAprove();
    const ids = [m.ana, m.bia, m.davi].map((q) => q.usuarioId);
    statusDe(await mudarRegra(m, { niveis: [dePessoas(ids)] }), 200);

    const nova = await reaplicada(m, p);

    expect((await fotografar(p.t.id)).editores).toEqual([m.ana.usuarioId, m.bia.usuarioId]);
    for (const editora of [m.ana, m.bia]) {
      expect(await nenhumaDas(m, nova, editora)).toEqual(nasDuas('403 aprovador_e_editor'));
      expect(await idsNaCentral(m, editora)).toEqual([]);
    }
    await ok(aprovar(m, nova.id, m.davi));
    expect((await tituloAgora(m, p.t.id)).status).toBe('aberto');
  });

  it('P15: sem incluir ninguém → reaplica e segue sem quem aprove, sem pular o nível', async () => {
    const { m, p } = await semQuemAprove();
    const nova = await reaplicada(m, p);
    for (const por of [m.ana, m.bia, m.davi, m.eva]) expect(await idsNaCentral(m, por)).toEqual([]);
    expect(await nenhumaDas(m, nova, m.ana)).toEqual(nasDuas('403 aprovador_e_editor'));
  });

  it('P16: quem reaplica não vira editor; se está no nível, aprova', async () => {
    const m = await mesaComEva();
    await comNiveis(m, porPessoas(1, 1, [m.eva.usuarioId]));
    const p = await pendente(m);
    const { regra } = p.t.aprovacao ?? { regra: m.regra };
    const nova = await reaplicada(m, p, { regra });
    expect((await fotografar(p.t.id)).editores).toEqual([]);
    await ok(aprovar(m, nova.id, m.eva));
  });

  it('P17 e P18: o criador e a editora reaplicam, mas seguem sem poder aprovar', async () => {
    const m = await mesaComEva();
    await comNiveis(m, porPessoas(1, 1, [m.caio.usuarioId, m.eva.usuarioId]));
    const p = await editado(m, (await pendente(m)).t, m.eva);
    const { regra } = p.t.aprovacao ?? { regra: m.regra };

    const deCaio = await reaplicada(m, p, { regra, por: m.caio });
    expect(await nenhumaDas(m, deCaio, m.caio)).toEqual(nasDuas('403 aprovador_e_criador'));
    const deEva = await reaplicada(m, deCaio, { regra });
    expect(await nenhumaDas(m, deEva, m.eva)).toEqual(nasDuas('403 aprovador_e_editor'));
  });
});

describe('Assinatura vencida, com título aguardando', () => {
  it('P19: reaplica pelas regras gravadas e segue aguardando; o módulo continua efetivo', async () => {
    const m = await mesaComEva([[['ana']]]);
    const p = await pendente(m);
    await encerrarAssinatura(m.assinaturaId);
    const nova = await reaplicada(m, p);
    expect(await idsNaCentral(m, m.ana)).toEqual([nova.id]);
    await ok(aprovar(m, nova.id, m.ana));
    expect(await recusaDaCentral(m, m.ana)).toBe('403 modulo_inativo');
  });

  it('P20: sem regra ativa → 422, nunca abre pelo módulo desligado', async () => {
    const m = await mesaComEva();
    const p = await pendente(m);
    await encerrarAssinatura(m.assinaturaId);
    await desativarRegras(m);
    expect(await negada(m, p, { por: m.eva })).toBe('422 sem_regra_aplicavel');
    expect(await resumoDo(p.t.id)).toEqual(['aguardando_aprovacao', 'pendente 1 0']);
  });
});

describe('Recusas', () => {
  it('P21: título aberto, rejeitado, liquidado ou cancelado → 409 transicao_invalida, com o status', async () => {
    const m = await mesaComEva([[['ana']]]);
    const ps: EmDecisao[] = [];
    for (const v of ['9000.00', '9000.01', '9000.02', '9000.03']) ps.push(await pendente(m, v));
    const [aberto, rejeitado, liquidado, cancelado] = ps;
    if (!aberto || !rejeitado || !liquidado || !cancelado) throw new Error('faltou título');
    await ok(aprovar(m, aberto.id, m.ana));
    await ok(rejeitar(m, rejeitado.id, m.ana));
    await ok(aprovar(m, liquidado.id, m.ana));
    await levarTituloA(liquidado.t.id, 'liquidado', (await tituloAgora(m, liquidado.t.id)).aprovadoEm);
    await cancelarOk({ ...m, t: cancelado.t });
    const mantida = await pendente(m, '9000.04');

    for (const [p, de] of [
      [aberto, 'aberto'],
      [rejeitado, 'rejeitado'],
      [liquidado, 'liquidado'],
      [cancelado, 'cancelado'],
    ] as const) {
      const recusa = await recusada(p.t, async () => reaplicar(m, p, { por: m.eva, versao: 2 }));
      expect(recusa).toMatchObject({ status: 409, codigo: 'transicao_invalida', detalhes: { de } });
    }
    expect(await idsNaCentral(m, m.ana)).toEqual([mantida.id]);
  });

  it('P22: versão velha, solicitação antiga, de outro título ou de outra empresa → a mesma resposta', async () => {
    const [m, outra] = [await mesaComEva(), await mesa()];
    const primeira = await pendente(m);
    const p = await editado(m, primeira.t, m.bia);
    const [deOutroTitulo, deOutraEmpresa] = [await pendente(m, '9000.01'), await pendente(outra)];
    const casos = [
      [p.id, 9],
      [primeira.id, 1],
      [primeira.id, 2],
      [deOutroTitulo.id, 1],
      [deOutraEmpresa.id, 1],
      [randomUUID(), 1],
    ] as const;
    const respostas = async (): Promise<unknown[]> => {
      const lidas: unknown[] = [];
      for (const [id, versao] of casos) {
        const resposta = await semMudar([p, deOutroTitulo, deOutraEmpresa], async () =>
          reaplicar(m, { t: p.t, id }, { por: m.eva, versao }),
        );
        expect(recusaDe(resposta)).toEqual({ status: 409, codigo: 'estado_alterado', detalhes: {} });
        lidas.push(erroSemRequestId(resposta));
      }
      return lidas;
    };

    const comRegra = await respostas();
    await desativarRegras(m);
    const todas = [...comRegra, ...(await respostas())];

    expect(new Set(todas.map((r) => JSON.stringify(r))).size).toBe(1);
  });

  it('P23: outra empresa → 404; sem aprovacoes.configurar ou sem titulos.ver → 403; sem sessão → 401', async () => {
    const [m, outra] = [await mesaComEva(), await mesaComEva()];
    const p = await pendente(m);
    const cega = await novaPessoa(m, { papel: 'admin_empresa', extras: [], negadas: ['titulos.ver'] });

    expect(await negada(outra, p, { por: outra.eva })).toBe('404 nao_encontrado');
    expect(await negada(m, p, { por: m.ana })).toBe('403 sem_permissao');
    expect(await negada(m, p, { por: cega })).toBe('403 sem_permissao');
    const rota = `/api/v1/titulos/${p.t.id}/reaplicar-aprovacao`;
    expect((await request(m.app).post(rota).send({ solicitacaoId: p.id, versao: 1 })).status).toBe(401);
  });

  it('corpo ou id inválido → 400 validacao, sem efeito', async () => {
    const m = await mesaComEva();
    const p = await pendente(m);
    const certo = { solicitacaoId: p.id, versao: 1 };
    for (const corpo of [
      {},
      { versao: 1 },
      { solicitacaoId: p.id },
      { ...certo, solicitacaoId: 'x' },
      { ...certo, versao: 0 },
      { ...certo, justificativa: 'Mudei a regra ontem' },
      { ...certo, regraId: m.regra.id },
    ]) {
      const caminho = `/titulos/${p.t.id}/reaplicar-aprovacao`;
      const recusa = await recusada(p.t, async () => enviar(m, caminho, { por: m.eva, corpo }));
      expect(recusa, JSON.stringify(corpo)).toMatchObject({ status: 400, codigo: 'validacao' });
    }
    const semId = await enviar(m, '/titulos/x/reaplicar-aprovacao', { por: m.eva, corpo: certo });
    expect(recusaDe(semId)).toMatchObject({ status: 400, codigo: 'validacao' });
  });

  it('P24: mesma chave → a mesma resposta e uma solicitação nova só', async () => {
    const m = await mesaComEva();
    const p = await pendente(m);
    const pedido = { por: m.eva, chave: novaChave('s55d') };
    const primeira = await reaplicar(m, p, pedido);
    const segunda = await reaplicar(m, p, pedido);
    tituloDoReaplicar(primeira);
    expect([segunda.status, segunda.body]).toEqual([200, primeira.body]);
    expect((await fotografar(p.t.id)).solicitacoes).toHaveLength(2);
  });
});

const Lista = z.object({ dados: z.array(z.object({ id: z.uuid(), acoesPermitidas: z.array(z.string()) })) });

/** `acoesPermitidas` do título no detalhe e na lista, que têm de dizer o mesmo. */
async function acoesPara(m: Mesa, por: Pessoa, id: string): Promise<readonly string[]> {
  const get = async (caminho: string): Promise<request.Response> =>
    request(m.app).get(`/api/v1/titulos${caminho}`).set('Cookie', `sid=${por.sessao.sid}`);
  const { acoesPermitidas } = tituloDe(await get(`/${id}`));
  const { dados } = Lista.parse(statusDe(await get(''), 200).body);
  expect(dados.find((t) => t.id === id)?.acoesPermitidas).toEqual(acoesPermitidas);
  return acoesPermitidas;
}

const DO_CRIADOR = ['editar', 'cancelar', 'anexar'];

describe('reaplicar_aprovacao em acoesPermitidas', () => {
  it('só para quem configura aprovações e só aguardando', async () => {
    const m = await mesaComEva([[['ana']]]);
    const p = await pendente(m);
    const abaixo = await lancarOk(m, '100.00');

    expect(await acoesPara(m, m.eva, p.t.id)).toEqual([...DO_CRIADOR, 'reaplicar_aprovacao']);
    expect(await acoesPara(m, m.ana, p.t.id)).not.toContain('reaplicar_aprovacao');
    expect(await acoesPara(m, m.eva, abaixo.id)).toEqual(DO_CRIADOR);

    await ok(rejeitar(m, p.id, m.ana));
    expect(await acoesPara(m, m.eva, p.t.id)).not.toContain('reaplicar_aprovacao');
  });

  it('vencida: fica enquanto o título aguarda e a rota aceita; decidido, some e a rota → modulo_inativo', async () => {
    const m = await mesaComEva([[['ana']]]);
    const p = await pendente(m);
    await encerrarAssinatura(m.assinaturaId);
    expect(await acoesPara(m, m.eva, p.t.id)).toContain('reaplicar_aprovacao');
    const nova = await reaplicada(m, p);

    await ok(aprovar(m, nova.id, m.ana));

    expect(await acoesPara(m, m.eva, p.t.id)).toEqual(DO_CRIADOR);
    expect(await negada(m, nova, { por: m.eva, versao: 2 })).toBe('403 modulo_inativo');
  });
});
