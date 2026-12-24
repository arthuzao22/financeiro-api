// S6.4d2 (QA) · cancelar o título com pedidos de excesso de multa e juros pendentes (RN-17, RN-18; D76 c) e o
// worker: encerrar o pedido, no cancelamento ou na edição, não avisa ninguém.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { porPessoas, type RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { cancelar } from '../../titulos/__tests__/apoio-de-cancelamento.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { auditoriasCompletas, fotografar } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import { recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import { type Titulo, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  entregarDaSolicitacao,
  EVENTOS_DA_SOLICITACAO,
  eventosPara,
  recebidasPor,
} from './apoio-de-avisos.js';
import { aprovar, type Mesa, mesaNa, mudarVencimento, ok, type Pessoa } from './apoio-de-decisoes.js';
import {
  aberto,
  cancelarTitulo,
  conferirEncerrados,
  conferirMantidos,
  deDuas,
  editarPor,
  excessosDe,
  ligarRegra,
  tudoDe,
} from './apoio-de-encerramento.js';
import { nuncaAprovado, regraDoExcesso } from './apoio-de-excesso.js';
import { idsNaCentral } from './apoio-da-central.js';
import { lidos } from './apoio-do-elenco.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Um app no arquivo todo. Davi pede; Ana ou Bia decidem. */
const app = novaApp();
let m: Mesa;
let regra: RegraDoCenario;

async function novaSala(): Promise<void> {
  m = await mesaNa(app);
  regra = await regraDoExcesso(m, porPessoas(1, 1, [m.ana.usuarioId, m.bia.usuarioId]));
}

const pedidosDe = async (t: Titulo): Promise<string[]> => excessosDe(m, t, { regra, por: m.davi });

describe('Cancelar com um pedido em cada parcela', () => {
  beforeAll(novaSala);

  it.each([
    ['aprovado', true],
    ['nunca aprovado', false],
  ])('título %s → 200; dois pedidos cancelados, uma auditoria e um evento cada', async (_caso, aprovado) => {
    const t = await aberto(m, deDuas, aprovado);
    const ids = await pedidosDe(t);
    const jaAuditadas = (await auditoriasCompletas(t.id)).length;

    const depois = tituloDe(statusDe(await cancelarTitulo(m, t), 200));

    expect([depois.status, ...depois.parcelas.map((p) => p.status)]).toEqual([
      'cancelado',
      'cancelada',
      'cancelada',
    ]);
    await conferirEncerrados(t, ids, { por: m.caio, acao: 'titulo.cancelar' });
    const novas = (await auditoriasCompletas(t.id)).slice(jaAuditadas).map((r) => r.acao);
    expect(novas.toSorted()).toEqual([
      'aprovacao.cancelar',
      'aprovacao.cancelar',
      'parcela.cancelar',
      'parcela.cancelar',
      'titulo.cancelar',
    ]);
    const naFila = await idsNaCentral(m, m.ana, '?limite=200');
    expect(ids.filter((id) => naFila.includes(id))).toEqual([]);
    expect(recusaDe(await aprovar(m, ids[0] ?? '', m.ana))).toMatchObject({ status: 409 });
  });

  it('o pedido já aprovado fica como está; só o pendente é cancelado', async () => {
    const t = await aberto(m, deDuas, false);
    const [decidido = '', pendente = ''] = await pedidosDe(t);
    await ok(aprovar(m, decidido, m.ana));

    statusDe(await cancelarTitulo(m, t), 200);

    expect((await fotografar(t.id)).solicitacoes.map((s) => [s.status, s.versao])).toEqual([
      ['aprovada', 2],
      ['cancelada', 2],
    ]);
    await conferirEncerrados(t, [pendente], { por: m.caio, acao: 'titulo.cancelar' });
  });

  it.each([
    ['versão velha', { versao: 99, justificativa: 'Lançado em duplicidade' }, 409, 'estado_alterado'],
    ['sem justificativa', { versao: 1, justificativa: '' }, 422, 'justificativa_obrigatoria'],
  ])('recusado (%s): os dois seguem pendentes', async (...caso) => {
    const [, corpo, status, codigo] = caso;
    const t = await aberto(m, deDuas, false);
    const ids = await pedidosDe(t);
    const antes = await tudoDe(t, ids);

    expect(recusaDe(await cancelar(m, { id: t.id, corpo }))).toMatchObject({ status, codigo });

    expect(await tudoDe(t, ids)).toEqual(antes);
    await conferirMantidos(ids);
  });
});

/** As solicitações citadas nos avisos que cada pessoa da mesa recebeu. */
async function avisadas(): Promise<string[]> {
  const pessoas: readonly Pessoa[] = [m.caio, m.ana, m.bia, m.davi];
  const recebidas = await recebidasPor(pessoas.map((p) => p.usuarioId));
  return recebidas.map(({ dados }) => lidos(dados).solicitacaoId ?? '');
}

describe('Worker: encerrar o pedido não gera aviso', () => {
  beforeAll(async () => {
    await novaSala();
    await ligarRegra(m, false);
  });

  it('no cancelamento e na edição fora de toda regra: três eventos entregues, ninguém avisado', async () => {
    const [cancelado, editado] = [await aberto(m, deDuas, false), await nuncaAprovado(m)];
    const ids = [...(await pedidosDe(cancelado)), ...(await pedidosDe(editado))];
    statusDe(await cancelarTitulo(m, cancelado), 200);
    statusDe(await mudarVencimento(m, { t: editado, por: m.bia }), 200);

    const eventos = await eventosPara(m.ref.empresa, EVENTOS_DA_SOLICITACAO);
    expect(eventos.map((e) => e.agregadoId).toSorted()).toEqual(ids.toSorted());
    await entregarDaSolicitacao(m.ref.empresa);

    expect(await avisadas()).toEqual([]);
  });

  it('na edição que volta para a aprovação: só a solicitação nova avisa', async () => {
    const t = await aberto(m, deDuas, false);
    const ids = await pedidosDe(t);
    await ligarRegra(m, true);
    statusDe(await editarPor(m, { t, por: m.bia }, { encargos: null }), 200);
    const nova = (await eventosPara(m.ref.empresa, ['aprovacao.aberta'])).map((e) => e.agregadoId);

    await entregarDaSolicitacao(m.ref.empresa);

    expect(nova).toHaveLength(1);
    expect(ids).not.toContain(nova[0]);
    const citadas = await avisadas();
    expect(citadas.length).toBeGreaterThan(0);
    expect(new Set(citadas)).toEqual(new Set(nova));
  });
});
