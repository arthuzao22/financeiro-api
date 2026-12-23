// S5.6c · fumaça dos avisos da solicitação no Postgres real: a rota publica, o destino do worker lê em
// `comSistema` e grava. Os cenários de borda ficam nos testes do QA.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import {
  destinoDe,
  entregarDaSolicitacao,
  EVENTOS_DA_SOLICITACAO,
  eventosPara,
  recebidasPor,
} from './apoio-de-avisos.js';
import { aprovar, mesa, ok, pendente } from './apoio-de-decisoes.js';
import { novaEva, reaplicar, tituloDoReaplicar } from './apoio-de-lote.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const tiposDe = async (usuarioId: string): Promise<string[]> =>
  (await recebidasPor([usuarioId])).map(({ tipo }) => tipo);

describe('S5.6c · avisos da solicitação', () => {
  it('abrir, avançar e reaplicar avisam quem precisa agir; repetir a entrega não duplica', async () => {
    const m = await mesa([[['ana', 'bia']], [['davi']]]);
    const eva = await novaEva(m);
    const { empresa } = m.ref;
    const p = await pendente(m);
    const [aberta] = await eventosPara(empresa, EVENTOS_DA_SOLICITACAO);
    expect(aberta).toMatchObject({
      tipo: 'aprovacao.aberta',
      agregadoId: p.id,
      payload: { motivo: 'criacao', autorId: m.caio.usuarioId },
    });

    await entregarDaSolicitacao(empresa);
    expect(await recebidasPor([m.ana.usuarioId, m.bia.usuarioId])).toMatchObject([
      { organizacaoId: empresa, dados: { tituloId: p.t.id, solicitacaoId: p.id, nivel: '1' } },
      { organizacaoId: empresa, tipo: 'aprovacao_pendente' },
    ]);
    expect(await tiposDe(m.davi.usuarioId)).toEqual([]);

    await ok(aprovar(m, p.id, m.ana));
    await entregarDaSolicitacao(empresa);
    expect(await tiposDe(m.davi.usuarioId)).toEqual(['aprovacao_pendente']);
    expect(await tiposDe(m.bia.usuarioId)).toHaveLength(1);

    tituloDoReaplicar(await reaplicar(m, p, { por: eva, versao: 2 }));
    await entregarDaSolicitacao(empresa);
    expect(await tiposDe(m.caio.usuarioId)).toEqual(['aprovacao_reaplicada']);
    expect(await tiposDe(eva.usuarioId)).toEqual([]);
    expect(await tiposDe(m.ana.usuarioId)).toHaveLength(2);
  });

  it('nível sem quem aprove avisa os administradores, inclusive quem criou', async () => {
    const m = await mesa([
      [['ana'], 1],
      [['ana'], 1],
    ]);
    await pendente(m);
    await entregarDaSolicitacao(m.ref.empresa);
    expect(await recebidasPor([m.caio.usuarioId])).toMatchObject([
      { tipo: 'aprovacao_sem_aprovador', dados: { nivel: '2', nivelAtual: '1' } },
    ]);
  });

  it('evento da empresa A com a solicitação da B: erro permanente e nenhum aviso', async () => {
    const [a, b] = [await mesa(), await mesa()];
    await pendente(b);
    const [evento] = await eventosPara(b.ref.empresa, EVENTOS_DA_SOLICITACAO);
    if (evento === undefined) throw new Error('a abertura não publicou evento');
    const entrega = destinoDe(evento.tipo).entregar({ ...evento, organizacaoId: a.ref.empresa });
    await expect(entrega).rejects.toThrow(ErroPermanenteDoEvento);
    const pessoas = [a, b].flatMap((m) => [m.ana, m.bia, m.davi, m.caio]);
    const todos = pessoas.map(({ usuarioId }) => usuarioId);
    expect(await recebidasPor(todos)).toEqual([]);
  });
});
