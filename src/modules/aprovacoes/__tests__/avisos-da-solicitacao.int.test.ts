// S5.6c (QA) · quem é avisado, da rota real até a notificação gravada (RN-08, RN-09, D61 g, D65 f, D66):
// os cenários do finance-analyst que dependem do banco, da ordem dos eventos ou de várias ações seguidas.
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  banco,
  encerrarAssinatura,
  encerrarTudo,
  entrar,
  trocar,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { suspender } from '../../equipe/__tests__/cenario-de-equipe.js';
import { ListaResposta, listar } from '../../notificacoes/__tests__/cenario-de-notificacoes.js';
import { lancarOk } from '../../titulos/__tests__/apoio-de-alcada.js';
import { cancelar } from '../../titulos/__tests__/apoio-de-cancelamento.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { comTotal } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import { editar, percentual } from '../../titulos/__tests__/apoio-de-edicao.js';
import type { SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import {
  entregarDaSolicitacao,
  EVENTOS_DA_SOLICITACAO,
  eventosPara,
  recebidasPor,
} from './apoio-de-avisos.js';
import {
  aprovar,
  aprovarNa,
  editado,
  type EmDecisao,
  novaPessoa,
  ok,
  type Pessoa,
  rejeitar,
  tituloAgora,
} from './apoio-de-decisoes.js';
import { loteOk, reaplicar, tituloDoReaplicar } from './apoio-de-lote.js';
import { caixas, type Elenco, elenco, lidos, type NivelDoElenco, pendenteDe } from './apoio-do-elenco.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Eva reaplica; devolve a solicitação nova. */
async function reaplicada(e: Elenco, p: EmDecisao, versao = 1): Promise<EmDecisao> {
  const t = tituloDoReaplicar(await reaplicar(e.m, p, { por: e.eva, versao }));
  const { rows } = await dono.query<{ id: string }>(
    `select id from solicitacoes_aprovacao where titulo_id = $1 and status = 'pendente'`,
    [t.id],
  );
  return { t, id: rows[0]?.id ?? '' };
}

describe('Quem pode decidir', () => {
  it('A17: os dois que editaram ficam de fora; a cada edição, só a solicitação nova avisa', async () => {
    const e = await elenco([[['ana', 'eva', 'fabio']]]);
    const p = await pendenteDe(e);
    const deEva = await editado(e.m, p.t, e.eva);
    await editado(e.m, deEva.t, e.fabio);

    await entregarDaSolicitacao(e.empresa);

    expect(await caixas(e)).toEqual({ ana: ['PEND 3.n1'] });
  });

  it('A39: o nível avança antes da entrega da abertura → só o nível de agora, uma vez', async () => {
    const e = await elenco([[['ana', 'bia']], [['davi']]]);
    const { id } = await pendenteDe(e);
    await ok(aprovar(e.m, id, e.ana));

    const [aberta, ...depois] = await eventosPara(e.empresa, EVENTOS_DA_SOLICITACAO);
    expect([aberta?.tipo, depois.length]).toEqual(['aprovacao.aberta', 1]);
    await entregarDaSolicitacao(e.empresa);

    expect(await caixas(e)).toEqual({ davi: ['PEND 1.n2'] });
  });

  it('A41: assinatura vencida, com título aguardando → o nível seguinte é avisado do mesmo jeito', async () => {
    const e = await elenco([[['ana']], [['davi']]]);
    const { id } = await pendenteDe(e);
    await encerrarAssinatura(e.m.assinaturaId);
    await ok(aprovar(e.m, id, e.ana));
    await entregarDaSolicitacao(e.empresa);
    expect(await caixas(e)).toEqual({ davi: ['PEND 1.n2'] });
  });

  it('A08 e A09: quem reaplica não recebe o de controle, mas recebe o de pendência se aprova', async () => {
    const e = await elenco([[['eva', 'fabio']]]);
    const p = await pendenteDe(e);
    await entregarDaSolicitacao(e.empresa);
    await reaplicada(e, p);
    await entregarDaSolicitacao(e.empresa);
    expect(await caixas(e)).toEqual({
      eva: ['PEND 1.n1', 'PEND 2.n1'],
      fabio: ['PEND 1.n1', 'PEND 2.n1', 'REAP 2'],
    });
  });
});

describe('Avisado = aceito pela rota de aprovar (A16 a A22)', () => {
  /** Uma pessoa de cada jeito, todas no nível; o mínimo alto mantém o nível aberto a cada aprovação. */
  async function todosNoNivel(): Promise<{ readonly e: Elenco; readonly gente: Record<string, Pessoa> }> {
    const e = await elenco([[['ana']]], { caio: { extras: ['titulos.aprovar'] } });
    const { m } = e;
    const gente = {
      criador: e.caio,
      editora: e.bia,
      ana: e.ana,
      administradora: e.eva,
      negada: await novaPessoa(m, { negadas: ['titulos.aprovar'] }),
      operador: await novaPessoa(m, { papel: 'operador', extras: [] }),
      financeiro: await novaPessoa(m, { papel: 'financeiro', extras: ['titulos.aprovar'] }),
      semVer: await novaPessoa(m, { negadas: ['titulos.ver'] }),
      suspensa: await novaPessoa(m),
    };
    return { e, gente };
  }

  async function trocarNivel(e: Elenco, colunas: string, valores: readonly unknown[]): Promise<void> {
    await dono.query(`update regra_niveis set ${colunas}, aprovacoes_minimas = 9 where regra_id = $1`, [
      e.m.regra.id,
      ...valores,
    ]);
  }

  async function conferir(
    { e, gente }: Awaited<ReturnType<typeof todosNoNivel>>,
    esperados: readonly string[],
  ): Promise<void> {
    const primeira = await pendenteDe(e);
    const p = await editado(e.m, primeira.t, e.bia);
    const vinculoId = await vinculoDe(e.empresa, gente.suspensa?.usuarioId ?? '');
    const daEva = { sessao: e.eva.sessao, corpo: { versao: 1 } };
    statusDe(await suspender(e.m.app, vinculoId, daEva), 200);

    await entregarDaSolicitacao(e.empresa);

    const avisados: string[] = [];
    const aceitos: string[] = [];
    for (const [nome, pessoa] of Object.entries(gente)) {
      const tipos = (await recebidasPor([pessoa.usuarioId])).map(({ tipo }) => tipo);
      if (tipos.includes('aprovacao_pendente')) avisados.push(nome);
      const { status } = await aprovarNa(e.m, aceitos.length + 1, { id: p.id, por: pessoa });
      if (status === 200) aceitos.push(nome);
    }
    expect(avisados).toEqual(aceitos);
    expect(aceitos).toEqual(esperados);
  }

  it('nível por pessoas', async () => {
    const todos = await todosNoNivel();
    const ids = Object.values(todos.gente).map(({ usuarioId }) => usuarioId);
    await trocarNivel(todos.e, 'aprovadores_usuario_ids = $2', [ids]);
    await conferir(todos, ['ana', 'administradora', 'financeiro', 'semVer']);
  });

  it('nível pelo papel aprovador', async () => {
    const todos = await todosNoNivel();
    await trocarNivel(todos.e, `aprovadores_usuario_ids = '{}', aprovadores_papel = $2`, ['aprovador']);
    await conferir(todos, ['ana', 'semVer']);
  });
});

async function vinculoDe(empresa: string, usuarioId: string): Promise<string> {
  const { rows } = await dono.query<{ id: string }>(
    'select id from organizacao_usuarios where organizacao_id = $1 and usuario_id = $2',
    [empresa, usuarioId],
  );
  return rows[0]?.id ?? '';
}

type Caixas = Awaited<ReturnType<typeof caixas>>;
const SEM_N2 = { eva: ['SEM 1.n2'], fabio: ['SEM 1.n2'] };

describe('Nível sem quem aprove', () => {
  it('A25 e A26: o N2 só tem o criador → avisado já ao criar; chegar nele não avisa de novo', async () => {
    const e = await elenco([[['ana']], [['caio']]], { caio: { extras: ['titulos.aprovar'] } });
    const { id } = await pendenteDe(e);
    await entregarDaSolicitacao(e.empresa);
    const esperado = { ana: ['PEND 1.n1'], ...SEM_N2 };
    expect(await caixas(e)).toEqual(esperado);

    await ok(aprovar(e.m, id, e.ana));
    await entregarDaSolicitacao(e.empresa);
    expect(await caixas(e)).toEqual(esperado);
  });

  it.each<readonly [string, 'ana' | 'bia', readonly NivelDoElenco[], Caixas, Caixas]>([
    [
      'A27: Ana, a única do N2, aprova o N1 → trava ali',
      'ana',
      [[['ana', 'bia']], [['ana']]],
      { ana: ['PEND 1.n1'], bia: ['PEND 1.n1'] },
      { ana: ['PEND 1.n1'], bia: ['PEND 1.n1'], ...SEM_N2 },
    ],
    [
      'A28: Bia aprova o N1 → Ana segue no N2, sem bloqueio',
      'bia',
      [[['ana', 'bia']], [['ana']]],
      { ana: ['PEND 1.n1'], bia: ['PEND 1.n1'] },
      { ana: ['PEND 1.n1', 'PEND 1.n2'], bia: ['PEND 1.n1'] },
    ],
    [
      'A29: Ana aprova 1 de 2 no N1 → o N2, só dela, já está perdido, sem mudar de nível',
      'ana',
      [[['ana', 'bia', 'davi'], 2], [['ana']]],
      { ana: ['PEND 1.n1'], bia: ['PEND 1.n1'], davi: ['PEND 1.n1'] },
      { ana: ['PEND 1.n1'], bia: ['PEND 1.n1'], davi: ['PEND 1.n1'], ...SEM_N2 },
    ],
  ])('%s', async (...caso) => {
    const [, quem, niveis, aoCriar, aoAprovar] = caso;
    const e = await elenco(niveis);
    const { id } = await pendenteDe(e);
    await entregarDaSolicitacao(e.empresa);
    expect(await caixas(e)).toEqual(aoCriar);

    await ok(aprovar(e.m, id, e[quem]));
    await entregarDaSolicitacao(e.empresa);
    expect(await caixas(e)).toEqual(aoAprovar);
  });

  it('A30: há uma pessoa e faltam duas aprovações → avisa quem ainda pode decidir e os administradores', async () => {
    const e = await elenco([[['ana', 'caio'], 2]], { caio: { extras: ['titulos.aprovar'] } });
    await pendenteDe(e);
    await entregarDaSolicitacao(e.empresa);
    expect(await caixas(e)).toEqual({ ana: ['PEND 1.n1'], eva: ['SEM 1.n1'], fabio: ['SEM 1.n1'] });
  });

  it('A37: administrador suspenso recebe o de controle, que lê se voltar, e não o pedido de ação', async () => {
    const e = await elenco([[['caio']]]);
    const p = await pendenteDe(e);
    await entregarDaSolicitacao(e.empresa);
    const vinculoId = await vinculoDe(e.empresa, e.fabio.usuarioId);
    const pedido = { sessao: e.eva.sessao, corpo: { versao: 1 } };
    statusDe(await suspender(e.m.app, vinculoId, pedido), 200);

    await reaplicada(e, p);
    await entregarDaSolicitacao(e.empresa);

    expect(await caixas(e)).toEqual({ eva: ['SEM 1.n1', 'SEM 2.n1'], fabio: ['SEM 1.n1', 'REAP 2'] });
  });

  it('A38: administrador sem titulos.ver não recebe nem um nem outro, ativo ou suspenso', async () => {
    const e = await elenco([[['caio']]], { fabio: { negadas: ['titulos.ver'] } });
    const p = await pendenteDe(e);
    const nova = await reaplicada(e, p);
    await entregarDaSolicitacao(e.empresa);
    expect(await caixas(e)).toEqual({ eva: ['SEM 2.n1'] });

    const vinculoId = await vinculoDe(e.empresa, e.fabio.usuarioId);
    const pedido = { sessao: e.eva.sessao, corpo: { versao: 1 } };
    statusDe(await suspender(e.m.app, vinculoId, pedido), 200);
    await reaplicada(e, nova);
    await entregarDaSolicitacao(e.empresa);
    expect(await caixas(e)).toEqual({ eva: ['SEM 2.n1', 'SEM 3.n1'] });
  });
});

/** Ana decide o único nível; o N2, quando há, não tem quem aprove (daria SEM). */
const TRAVADA: readonly NivelDoElenco[] = [[['ana']], [['caio']]];

const cancelarAgora = async (e: Elenco, { t }: EmDecisao): Promise<unknown> => {
  const corpo = { versao: t.versao, justificativa: 'Lançado em duplicidade' };
  return statusDe(await cancelar(e.m, { id: t.id, sessao: e.eva.sessao, corpo }), 200);
};

const sairDaAlcada = async (e: Elenco, { t }: EmDecisao): Promise<unknown> => {
  const corpo = { versao: t.versao, justificativa: 'Fornecedor reviu o valor', ...comTotal(t, '4000.00') };
  return statusDe(await editar(e.m.app, e.eva.sessao, { id: t.id, corpo }), 200);
};

describe('A40: a solicitação se resolveu antes da entrega', () => {
  it.each<
    readonly [string, readonly NivelDoElenco[], (e: Elenco, p: EmDecisao) => Promise<unknown>, string, Caixas]
  >([
    ['aprovada', [[['ana']]], async (e, p) => ok(aprovar(e.m, p.id, e.ana)), 'aberto', {}],
    ['rejeitada', TRAVADA, async (e, p) => ok(rejeitar(e.m, p.id, e.ana)), 'rejeitado', {}],
    ['cancelada com o título', TRAVADA, cancelarAgora, 'cancelado', {}],
    ['dispensada, fora de toda regra', TRAVADA, sairDaAlcada, 'aberto', {}],
    [
      'substituída: avisa só a nova',
      TRAVADA,
      async (e, p) => editado(e.m, p.t, e.eva),
      'aguardando_aprovacao',
      { ana: ['PEND 3.n1'], eva: ['SEM 3.n2'], fabio: ['REAP 2', 'SEM 3.n2'] },
    ],
  ])('%s → nem pendência nem bloqueio dela; o de reaplicação, que já aconteceu, sai', async (...caso) => {
    const [, niveis, resolver, status, esperado] = caso;
    const e = await elenco(niveis);
    const rateio = percentual([e.m.ref.categorias[0], '100']);
    const t = await lancarOk(e.m, '9000.00', { rateio });
    const { rows } = await dono.query<{ id: string }>(
      'select id from solicitacoes_aprovacao where titulo_id = $1',
      [t.id],
    );
    const nova = await reaplicada(e, { t, id: rows[0]?.id ?? '' });
    await resolver(e, nova);
    expect((await tituloAgora(e.m, t.id)).status).toBe(status);

    await entregarDaSolicitacao(e.empresa);

    expect(await caixas(e)).toEqual({ fabio: ['REAP 2'], ...esperado });
  });
});

async function noPainel(
  e: Elenco,
  sessao: SessaoWeb,
): Promise<{ tipo: string; organizacaoId: string | null }[]> {
  const { dados } = ListaResposta.parse(statusDe(await listar(e.m.app, sessao), 200).body);
  return dados.map(({ tipo, organizacaoId }) => ({ tipo, organizacaoId }));
}

describe('Empresas e conteúdo', () => {
  it('A42b: Ana aprova em X e em Y; cada aviso leva a sua empresa e só aparece nela', async () => {
    const [x, y] = [await elenco([[['ana']], [['caio']]]), await elenco([[['bia']]])];
    await vincular(y.empresa, x.ana.usuarioId, { papel: 'aprovador' });
    await pendenteDe(x);
    await entregarDaSolicitacao(x.empresa);

    expect(await caixas(y)).toEqual({});
    const deX = { tipo: 'aprovacao_pendente', organizacaoId: x.empresa };
    expect(await recebidasPor([x.ana.usuarioId])).toMatchObject([deX]);
    const sessao = await entrar(x.m.app, x.m.ana.email);
    statusDe(await trocar(x.m.app, sessao, x.empresa), 200);
    expect(await noPainel(x, sessao)).toEqual([deX]);
    statusDe(await trocar(x.m.app, sessao, y.empresa), 200);
    expect(await noPainel(x, sessao)).toEqual([]);
  });

  it('GET /notificacoes: cada um vê só o seu; quem não foi avisado não vê nada', async () => {
    const e = await elenco([[['ana']], [['caio']]]);
    await pendenteDe(e);
    await entregarDaSolicitacao(e.empresa);
    const tipos = async ({ sessao }: Pessoa): Promise<string[]> =>
      (await noPainel(e, sessao)).map(({ tipo }) => tipo);

    expect(await tipos(e.ana)).toEqual(['aprovacao_pendente']);
    expect(await tipos(e.eva)).toEqual(['aprovacao_sem_aprovador']);
    for (const fora of [e.bia, e.davi, e.caio]) expect(await tipos(fora)).toEqual([]);
  });

  it('os três avisos: descrição e ids; nada de valor, fornecedor, justificativa ou quem agiu', async () => {
    const e = await elenco([[['ana']], [['caio']]]);
    await dono.query(`update pessoas set nome = 'Fornecedor Sigiloso' where organizacao_id = $1`, [
      e.empresa,
    ]);
    await banirNomes(e);
    const p = await pendenteDe(e, '9123.45');
    await reaplicada(e, await editado(e.m, p.t, e.eva));
    await entregarDaSolicitacao(e.empresa);

    const recebidas = await recebidasPor([e.ana.usuarioId, e.eva.usuarioId, e.fabio.usuarioId]);

    expect(new Set(recebidas.map(({ tipo }) => tipo)).size).toBe(3);
    const texto = JSON.stringify(recebidas.map(({ titulo, corpo, dados }) => [titulo, corpo, dados]));
    expect(texto).toContain('Compra de insumos');
    for (const proibido of [
      '9123',
      '9.123',
      'Sigiloso',
      'adiou',
      'Nome Real',
      e.eva.usuarioId,
      e.caio.usuarioId,
    ]) {
      expect(texto).not.toContain(proibido);
    }
    const campos = new Set(recebidas.flatMap(({ dados }) => Object.keys(lidos(dados))));
    expect([...campos].sort()).toEqual(['deduplicacao', 'nivel', 'nivelAtual', 'solicitacaoId', 'tituloId']);
    const eventos = JSON.stringify(
      (await eventosPara(e.empresa, EVENTOS_DA_SOLICITACAO)).map((v) => v.payload),
    );
    for (const proibido of ['9123', 'Sigiloso', 'adiou', 'insumos']) expect(eventos).not.toContain(proibido);
  });
});

/** Dá um nome reconhecível a quem age, para procurá-lo no texto. */
async function banirNomes(e: Elenco): Promise<void> {
  const ids = [e.eva.usuarioId, e.caio.usuarioId];
  const mudar = { where: { id: { in: ids } }, data: { nome: 'Nome Real' } };
  expect(await banco.comSistema(async (tx) => tx.usuario.updateMany(mudar))).toEqual({ count: 2 });
}

describe('Lote', () => {
  it('avançar três títulos juntos avisa o nível seguinte de cada um; repetir a entrega, nada', async () => {
    const e = await elenco([[['ana']], [['davi', 'fabio']]]);
    const ps: EmDecisao[] = [];
    for (const valor of ['9000.00', '9000.01', '9000.02']) ps.push(await pendenteDe(e, valor));
    await entregarDaSolicitacao(e.empresa);
    await loteOk(e.m, e.ana, ...ps.map((p) => [p] as const));
    await entregarDaSolicitacao(e.empresa);
    await entregarDaSolicitacao(e.empresa);

    const tres = Array<string>(3).fill('PEND 1.n2');
    expect(await caixas(e)).toEqual({ ana: Array(3).fill('PEND 1.n1'), davi: tres, fabio: tres });
    const deDavi = (await recebidasPor([e.davi.usuarioId])).map(({ dados }) => lidos(dados).tituloId);
    expect(deDavi.sort()).toEqual(ps.map(({ t }) => t.id).sort());
  });
});
