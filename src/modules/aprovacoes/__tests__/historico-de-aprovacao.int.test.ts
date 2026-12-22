// S5.5c (QA) · GET /titulos/:id/aprovacoes: todas as solicitações do título, da última para a primeira,
// com níveis e decisões; com o módulo ligado ou não (RN-08, RN-12, D61 f, D65 d).
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  inserirDispensa,
  inserirSolicitacao,
  porPapel,
  porPessoas,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { comoDonoEmTransacao, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  criarEmpresa,
  encerrarAssinatura,
  encerrarTudo,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { suspender } from '../../equipe/__tests__/cenario-de-equipe.js';
import { lancarOk } from '../../titulos/__tests__/apoio-de-alcada.js';
import { cancelarOk } from '../../titulos/__tests__/apoio-de-cancelamento.js';
import { comTotal } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import { editar, percentual, recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import { type Titulo, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import { comNiveis, historicoDe, idsNaCentral, type NoHistorico, pedir } from './apoio-da-central.js';
import {
  aprovar,
  aprovarNa,
  editado,
  type Mesa,
  mesa,
  MOTIVO,
  novaPessoa,
  ok,
  pendente,
  rejeitar,
  tituloAgora,
} from './apoio-de-decisoes.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** O reenvio do rejeitado ainda não tem rota: a solicitação 2 e o título em aprovação, num COMMIT só. */
async function reenviar(m: Mesa, t: Titulo): Promise<Titulo> {
  const niveis = [porPessoas(1, 1, [m.ana.usuarioId, m.bia.usuarioId, m.davi.usuarioId])];
  const dados = { organizacaoId: m.ref.empresa, tituloId: t.id, numero: 2, motivo: 'reenvio' };
  await comoDonoEmTransacao(async (c) => {
    await inserirSolicitacao({ ...dados, regra: { ...m.regra, niveis } }, c);
    await c.query(`update titulos set status = 'aguardando_aprovacao', versao = versao + 1 where id = $1`, [
      t.id,
    ]);
  });
  return tituloAgora(m, t.id);
}

/** D61 f: o reenvio que saiu de toda regra; a dispensa e o título aberto, num COMMIT só. */
async function reenviarDispensado(m: Mesa, t: Titulo): Promise<void> {
  await comoDonoEmTransacao(async (c) => {
    await inserirDispensa({ organizacaoId: m.ref.empresa, tituloId: t.id, numero: 2 }, c);
    await c.query(`update titulos set status = 'aberto', versao = versao + 1 where id = $1`, [t.id]);
  });
}

/** Nenhuma rota apaga vínculo (só suspende): apagado como dono, sem os gatilhos. */
async function semVinculo(vinculoId: string): Promise<void> {
  await comoDonoEmTransacao(async (c) => {
    await c.query(`set local session_replication_role = 'replica'`);
    const { rowCount } = await c.query('delete from organizacao_usuarios where id = $1', [vinculoId]);
    expect(rowCount).toBe(1);
  });
}

async function comValor(m: Mesa, t: Titulo, valor: string): Promise<Titulo> {
  const corpo = { versao: t.versao, justificativa: 'Fornecedor reviu o valor', ...comTotal(t, valor) };
  const resposta = await editar(m.app, m.caio.sessao, { id: t.id, corpo });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return tituloDe(resposta);
}

const resumo = (historico: readonly NoHistorico[]): unknown[] =>
  historico.map((s) => [s.numero, s.status, s.motivo, s.decisoes.map((d) => d.decisao)]);

const semAcoes = (historico: readonly NoHistorico[]): boolean =>
  historico.every((s) => s.acoesPermitidas.length === 0);

describe('Todas as solicitações do título', () => {
  it('rejeitada, substituída, aprovada, dispensada e cancelada, da última para a primeira', async () => {
    const m = await mesa();
    const t = await lancarOk(m, '9000.00', { rateio: percentual([m.ref.categorias[0], '100']) });
    const [primeira = ''] = await idsNaCentral(m, m.ana);
    await ok(rejeitar(m, primeira, m.ana));
    const reenviado = await reenviar(m, await tituloAgora(m, t.id));
    const terceira = await editado(m, reenviado, m.bia);
    await ok(aprovar(m, terceira.id, m.ana));
    await editado(m, await tituloAgora(m, t.id), m.caio);
    const barato = await comValor(m, await tituloAgora(m, t.id), '4000.00');
    expect(barato.status).toBe('aberto');
    const caro = await comValor(m, barato, '9000.00');

    const antes = await historicoDe(m, m.ana, t.id);
    expect(antes.map((s) => s.acoesPermitidas.length)).toEqual([2, 0, 0, 0, 0]);
    expect(antes[0]?.status).toBe('pendente');

    await cancelarOk({ ...m, t: caro });

    const historico = await historicoDe(m, m.ana, t.id);
    expect(resumo(historico)).toEqual([
      [5, 'cancelada', 'alteracao', []],
      [4, 'dispensada', 'alteracao', []],
      [3, 'aprovada', 'alteracao', ['aprovar']],
      [2, 'substituida', 'reenvio', []],
      [1, 'rejeitada', 'criacao', ['rejeitar']],
    ]);
    expect(semAcoes(historico)).toBe(true);
    expect(historico.map((s) => s.regra)).toEqual(Array(5).fill(m.regra));
    expect(historico.at(-1)?.decisoes[0]).toMatchObject({
      nivel: 1,
      pessoa: { id: m.ana.usuarioId, nome: 'Usuário Teste' },
      justificativa: MOTIVO,
    });
  });

  it('dispensada no reenvio: sem regra, nível, níveis nem decisões (D61 f)', async () => {
    const m = await mesa();
    const p = await pendente(m);
    await ok(rejeitar(m, p.id, m.ana));
    await reenviarDispensado(m, p.t);

    const [dispensada, rejeitada] = await historicoDe(m, m.ana, p.t.id);

    expect(dispensada).toMatchObject({ numero: 2, status: 'dispensada', motivo: 'reenvio', regra: null });
    expect(dispensada).toMatchObject({ nivelAtual: null, niveis: [], decisoes: [], acoesPermitidas: [] });
    expect(rejeitada).toMatchObject({ numero: 1, status: 'rejeitada', regra: m.regra });
  });

  it('níveis por pessoa e por papel como eram ao abrir; decisões na ordem, cada uma no seu nível', async () => {
    const m = await mesa();
    const ids = [m.ana.usuarioId, m.bia.usuarioId];
    const comDois = await comNiveis(m, porPessoas(1, 2, ids), porPapel(2, 1, 'aprovador'));
    const { t, id } = await pendente(comDois);
    await comNiveis(comDois, porPessoas(1, 1, [m.davi.usuarioId]));
    for (const [i, por] of [m.bia, m.ana, m.davi].entries()) await ok(aprovarNa(m, i + 1, { id, por }));

    const [s, ...resto] = await historicoDe(m, m.caio, t.id);

    expect(resto).toEqual([]);
    expect(s).toMatchObject({ id, versao: 4, status: 'aprovada', nivelAtual: 2, regra: comDois.regra });
    const nomeadas = ids.map((quem) => ({ id: quem, nome: 'Usuário Teste' }));
    expect(s?.niveis).toEqual([
      { ordem: 1, aprovacoesMinimas: 2, papel: null, usuarios: nomeadas },
      { ordem: 2, aprovacoesMinimas: 1, papel: 'aprovador', usuarios: [] },
    ]);
    expect(s?.decisoes.map((d) => [d.nivel, d.pessoa.id, d.justificativa])).toEqual([
      [1, m.bia.usuarioId, null],
      [1, m.ana.usuarioId, null],
      [2, m.davi.usuarioId, null],
    ]);
  });

  it('título que nunca precisou de aprovação → lista vazia', async () => {
    const m = await mesa();
    const t = await lancarOk(m, '100.00');
    expect(await historicoDe(m, m.ana, t.id)).toEqual([]);
  });
});

describe('Quem lê e o que pode fazer', () => {
  it('as ações são de quem lê: criador, editora, quem decidiu e quem só tem titulos.ver ficam sem', async () => {
    const m = await mesa([[['ana', 'bia', 'davi'], 2]]);
    const p = await editado(m, (await pendente(m)).t, m.bia);
    await ok(aprovar(m, p.id, m.ana));
    const operador = await novaPessoa(m, { papel: 'operador' });
    const leitura = await novaPessoa(m, { papel: 'leitura', extras: [] });

    for (const por of [m.caio, m.bia, m.ana, operador, leitura]) {
      const historico = await historicoDe(m, por, p.t.id);
      expect(historico).toHaveLength(2);
      expect(semAcoes(historico)).toBe(true);
    }
    const [doDavi] = await historicoDe(m, m.davi, p.t.id);
    expect(doDavi).toMatchObject({ versao: 2, acoesPermitidas: ['aprovar', 'rejeitar'] });
  });

  it('nomeado sem titulos.aprovar lê o histórico, sem ações', async () => {
    const m = await mesa();
    const nomeado = await novaPessoa(m, { negadas: ['titulos.aprovar'] });
    const { t } = await pendente(await comNiveis(m, porPessoas(1, 1, [nomeado.usuarioId])));
    expect(semAcoes(await historicoDe(m, nomeado, t.id))).toBe(true);
  });

  it('assinatura vencida: ações enquanto está pendente; decidida, o histórico continua (D65 d)', async () => {
    const m = await mesa();
    const { t, id } = await pendente(m);
    await encerrarAssinatura(m.assinaturaId);
    expect((await historicoDe(m, m.ana, t.id))[0]?.acoesPermitidas).toEqual(['aprovar', 'rejeitar']);

    await ok(aprovar(m, id, m.ana));

    expect(recusaDe(await pedir(m, m.ana, '/aprovacoes'))).toMatchObject({ codigo: 'modulo_inativo' });
    const historico = await historicoDe(m, m.ana, t.id);
    expect(resumo(historico)).toEqual([[1, 'aprovada', 'criacao', ['aprovar']]]);
    expect(semAcoes(historico)).toBe(true);
  });

  it('sem sessão → 401; de outra empresa ou que não existe → 404; id que não é uuid → 400', async () => {
    const [m, outra] = [await mesa(), await mesa()];
    const { t } = await pendente(m);
    const recusa = async (id: string): Promise<unknown> => {
      const { status, codigo } = recusaDe(await pedir(outra, outra.ana, `/titulos/${id}/aprovacoes`));
      return [status, codigo];
    };

    expect((await request(m.app).get(`/api/v1/titulos/${t.id}/aprovacoes`)).status).toBe(401);
    expect(await recusa(t.id)).toEqual([404, 'nao_encontrado']);
    expect(await recusa(randomUUID())).toEqual([404, 'nao_encontrado']);
    expect(await recusa('x')).toEqual([400, 'validacao']);
  });
});

describe('Nomes', () => {
  it('convidado que ainda não aceitou sai com nome null, e não atrapalha as ações dos outros', async () => {
    const m = await mesa();
    const convidado = await novaPessoa(m, { status: 'convidado' });
    const ids = [m.ana.usuarioId, convidado.usuarioId];
    const { t } = await pendente(await comNiveis(m, porPessoas(1, 1, ids)));

    const [s] = await historicoDe(m, m.ana, t.id);

    expect(s?.niveis[0]?.usuarios).toEqual([
      { id: m.ana.usuarioId, nome: 'Usuário Teste' },
      { id: convidado.usuarioId, nome: null },
    ]);
    expect(s?.acoesPermitidas).toEqual(['aprovar', 'rejeitar']);
  });

  it('ex-membro, mesmo com vínculo em outra empresa: a decisão dele fica, com nome null', async () => {
    const m = await mesa([[['ana', 'bia'], 2]]);
    const { t, id } = await pendente(m);
    await ok(aprovar(m, id, m.ana));
    await vincular(await criarEmpresa(), m.ana.usuarioId, { papel: 'admin_empresa' });
    await semVinculo(m.ana.vinculoId);

    const [s] = await historicoDe(m, m.bia, t.id);

    const ana = { id: m.ana.usuarioId, nome: null };
    expect(s?.decisoes.map((d) => [d.decisao, d.pessoa])).toEqual([['aprovar', ana]]);
    expect(s?.niveis[0]?.usuarios[0]).toEqual(ana);
    expect(s?.acoesPermitidas).toEqual(['aprovar', 'rejeitar']);
  });

  it('quem decidiu e foi suspenso continua com o nome na decisão e no nível', async () => {
    const m = await mesa([[['ana', 'bia'], 2]]);
    const { t, id } = await pendente(m);
    await ok(aprovar(m, id, m.ana));
    const suspensa = await suspender(m.app, m.ana.vinculoId, {
      sessao: m.caio.sessao,
      corpo: { versao: 1 },
    });
    expect(suspensa.status, JSON.stringify(suspensa.body)).toBe(200);

    const [s] = await historicoDe(m, m.bia, t.id);

    const ana = { id: m.ana.usuarioId, nome: 'Usuário Teste' };
    expect(s?.decisoes.map((d) => d.pessoa)).toEqual([ana]);
    expect(s?.niveis[0]?.usuarios[0]).toEqual(ana);
  });
});
