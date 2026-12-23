// S5.6d · quem criou o título fica sabendo do fim da aprovação (D60 h, D66 a), da rota até o painel.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { suspender } from '../../equipe/__tests__/cenario-de-equipe.js';
import { ListaResposta, listar } from '../../notificacoes/__tests__/cenario-de-notificacoes.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { entregarDaSolicitacao, recebidasPor } from './apoio-de-avisos.js';
import { aprovar, aprovarNa, editado, ok, postarRejeitar } from './apoio-de-decisoes.js';
import { loteOk } from './apoio-de-lote.js';
import {
  caixas,
  despachante,
  drenar,
  elenco,
  esvaziarOutbox,
  lidos,
  pendenteDe,
  vinculoDe,
} from './apoio-do-elenco.js';

beforeEach(esvaziarOutbox);
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('Aviso a quem criou o título', () => {
  it('só no fim: o nível que avança não avisa; aprovado, uma vez, e aparece no painel dele', async () => {
    const e = await elenco([[['ana']], [['davi']]]);
    const { t, id } = await pendenteDe(e);
    await ok(aprovar(e.m, id, e.ana));
    await drenar(despachante().despachante);
    expect((await caixas(e)).caio).toBeUndefined();

    await ok(aprovarNa(e.m, 2, { id, por: e.davi }));
    expect((await drenar(despachante().despachante)).falhas).toBe(0);
    await Promise.all([1, 2, 3].map(async () => entregarDaSolicitacao(e.empresa)));

    expect((await caixas(e)).caio).toEqual(['APROV 1']);
    const { dados } = ListaResposta.parse(statusDe(await listar(e.m.app, e.caio.sessao), 200).body);
    expect(dados).toMatchObject([
      { tipo: 'titulo_aprovado', organizacaoId: e.empresa, dados: { tituloId: t.id, solicitacaoId: id } },
    ]);
  });

  it('RN-12: rejeitado avisa sem a justificativa, o valor nem quem rejeitou', async () => {
    const e = await elenco([[['ana']]]);
    const { id } = await pendenteDe(e, '9123.45');
    const corpo = { versao: 1, justificativa: 'Fornecedor Sigiloso cobrou a mais' };
    await ok(postarRejeitar(e.m, { id, por: e.ana, corpo }));
    await entregarDaSolicitacao(e.empresa);

    const [aviso, ...resto] = await recebidasPor([e.caio.usuarioId]);
    expect([aviso?.tipo, resto.length]).toEqual(['titulo_rejeitado', 0]);
    const texto = JSON.stringify(aviso);
    for (const proibido of ['Sigiloso', '9123', e.ana.usuarioId]) expect(texto).not.toContain(proibido);
    expect(Object.keys(lidos(aviso?.dados)).sort()).toEqual(['deduplicacao', 'solicitacaoId', 'tituloId']);
  });

  it('editado por outra pessoa: só a solicitação nova, aprovada, avisa, e só quem criou', async () => {
    const e = await elenco([[['ana']]]);
    const nova = await editado(e.m, (await pendenteDe(e)).t, e.eva);
    await ok(aprovar(e.m, nova.id, e.ana));
    await entregarDaSolicitacao(e.empresa);
    expect(await caixas(e)).toEqual({ caio: ['APROV 2'] });
  });

  it('criador suspenso não recebe', async () => {
    const e = await elenco([[['ana']]]);
    const { id } = await pendenteDe(e);
    const vinculoId = await vinculoDe(e.empresa, e.caio.usuarioId);
    const pedido = { sessao: e.eva.sessao, corpo: { versao: 1 } };
    statusDe(await suspender(e.m.app, vinculoId, pedido), 200);
    await ok(aprovar(e.m, id, e.ana));
    await entregarDaSolicitacao(e.empresa);
    expect(await caixas(e)).toEqual({});
  });

  it('lote: um aviso por título', async () => {
    const e = await elenco([[['ana']]]);
    const ps = [await pendenteDe(e, '9000.00'), await pendenteDe(e, '9000.01')];
    await loteOk(e.m, e.ana, ...ps.map((p) => [p] as const));
    await entregarDaSolicitacao(e.empresa);
    const recebidas = await recebidasPor([e.caio.usuarioId]);
    expect(recebidas.map(({ tipo }) => tipo)).toEqual(['titulo_aprovado', 'titulo_aprovado']);
    const titulos = recebidas.map(({ dados }) => lidos(dados).tituloId);
    expect(titulos.sort()).toEqual(ps.map(({ t }) => t.id).sort());
  });
});
