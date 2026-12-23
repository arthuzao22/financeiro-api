// S5.2 · migration 07b aprovacoes_protecoes (docs/04 P12; D60, D61; RN-08 a RN-12): o ciclo depois da
// abertura. A solicitação avança e encerra só com as decisões; o título só abre com a última
// aprovada ou dispensada, só volta à aprovação com uma pendente nova (M1) e só cancela com ela
// encerrada; uma rejeição não se apaga (M2).
import { afterAll, describe, expect, it } from 'vitest';
import {
  ABERTO,
  APROVADO,
  CANCELADO,
  cancelarNa,
  carlaAprova,
  type Cena,
  cenaAprovada,
  cenaDeAprovacao,
  cenaRejeitada,
  editadoPor,
  EM_APROVACAO,
  irAoNivelDois,
  LIQUIDADO,
  mudarTitulo,
  na,
  NO_NIVEL_1,
  pessoasDaAprovacao,
  RECUSA,
  sessaoDe,
  situacaoDe,
} from './cena-de-aprovacao.js';
import { decidir, inserirDispensa, inserirSolicitacao, mudarSolicitacao } from './cenario-de-aprovacoes.js';
import { comoApp, comoDonoEmTransacao, dono, encerrarPools, type Executor } from './cenario-de-cadastros.js';
import { baixarTodas, estornarTodas } from './cenario-de-baixas.js';
import {
  baixarParcela,
  cancelarTitulo,
  completoDa,
  inserirTituloDa,
  levarTituloA,
} from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const anaRejeita = async (c: Cena, executor: Executor): Promise<string> =>
  decidir({ ...c, usuarioId: c.ana, decisao: 'rejeitar' }, executor);

describe('avanço e encerramento (D60 a, D61 d; RN-08, RN-12)', () => {
  it('RN-08: dois níveis cumpridos → solicitação aprovada e título aberto com aprovado_em', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    expect(await situacaoDe(c.tituloId)).toEqual({ ...NO_NIVEL_1, nivel: 2 });
    await na(c, c.carla, async (x) => {
      await carlaAprova(c, x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    expect(await situacaoDe(c.tituloId)).toEqual({
      titulo: 'aberto',
      aprovado: true,
      numero: 1,
      solicitacao: 'aprovada',
      nivel: 2,
    });
  });

  it('RN-08: nível não avança sem o mínimo, não pula e não zera', async () => {
    const c = await cenaDeAprovacao();
    await na(c, c.ana, async (x) => decidir({ ...c, usuarioId: c.ana }, x));
    for (const sql of ['nivel_atual = 2', 'nivel_atual = 3', 'nivel_atual = null']) {
      await expect(
        na(c, c.ana, async (x) => mudarSolicitacao(c.solicitacaoId, sql, x)),
      ).rejects.toMatchObject(RECUSA.nivel);
      await expect(mudarSolicitacao(c.solicitacaoId, sql)).rejects.toMatchObject(RECUSA.nivel);
    }
  });

  it('RN-08: nível não volta nem passa do último', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    for (const sql of ['nivel_atual = 1', 'nivel_atual = 3']) {
      await expect(mudarSolicitacao(c.solicitacaoId, sql)).rejects.toMatchObject(RECUSA.nivel);
    }
  });

  it('RN-08: aprovada com 0 de 2, 1 de 2, sem avançar ou sem o 2º nível → recusada até para o dono', async () => {
    const c = await cenaDeAprovacao();
    const passos = [
      async (): Promise<unknown> => decidir({ ...c, usuarioId: c.ana }),
      async (): Promise<unknown> => decidir({ ...c, usuarioId: c.bia }),
      async (): Promise<unknown> => mudarSolicitacao(c.solicitacaoId, 'nivel_atual = 2'),
    ];
    const aprovar = async (): Promise<void> => mudarSolicitacao(c.solicitacaoId, `status = 'aprovada'`);
    await expect(aprovar()).rejects.toMatchObject(RECUSA.semMinimo);
    for (const passo of passos) {
      await passo();
      await expect(aprovar()).rejects.toMatchObject(RECUSA.semMinimo);
    }
  });

  it('RN-12: rejeitada só com uma decisão de rejeição', async () => {
    const c = await cenaDeAprovacao();
    await decidir({ ...c, usuarioId: c.ana });
    await expect(mudarSolicitacao(c.solicitacaoId, `status = 'rejeitada'`)).rejects.toMatchObject(
      RECUSA.semRejeicao,
    );
  });

  it.each(['substituida', 'dispensada', 'cancelada', 'pendente'])(
    'M2 (RN-12, D61 d): com uma rejeição, a solicitação não vira %s',
    async (status) => {
      const c = await cenaDeAprovacao();
      await na(c, c.ana, async (x) => anaRejeita(c, x));
      await expect(mudarSolicitacao(c.solicitacaoId, `status = '${status}'`)).rejects.toMatchObject(
        RECUSA.soRejeitada,
      );
    },
  );

  it('RN-12: uma rejeição encerra o ciclo e o título fica rejeitado', async () => {
    const c = await cenaRejeitada();
    expect(await situacaoDe(c.tituloId)).toEqual({
      ...NO_NIVEL_1,
      titulo: 'rejeitado',
      solicitacao: 'rejeitada',
    });
  });

  it('D60: solicitação encerrada não muda, nem para o dono', async () => {
    const c = await cenaAprovada();
    for (const sql of [`status = 'cancelada'`, `status = 'pendente'`, 'nivel_atual = 1']) {
      await expect(mudarSolicitacao(c.solicitacaoId, sql)).rejects.toMatchObject(RECUSA.encerrada);
    }
  });

  it.each([
    `regra_snapshot = regra_snapshot || '{"x": 1}'`,
    `motivo = 'alteracao'`,
    'numero = 2',
    'titulo_id = gen_random_uuid()',
    `created_at = now() - interval '1 day'`,
  ])('A1: %s na pendente → recusado, até para o dono', async (sql) => {
    const c = await cenaDeAprovacao();
    await expect(mudarSolicitacao(c.solicitacaoId, sql)).rejects.toMatchObject(RECUSA.colunaFixa);
  });

  it('RN-08, RN-12: aprovada sem abrir o título, ou rejeitada sem rejeitá-lo → recusadas no COMMIT', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    await expect(na(c, c.carla, async (x) => carlaAprova(c, x))).rejects.toMatchObject(RECUSA.incoerente);

    const r = await cenaDeAprovacao();
    const semTitulo = na(r, r.ana, async (x) => {
      await anaRejeita(r, x);
      await mudarSolicitacao(r.solicitacaoId, `status = 'rejeitada'`, x);
    });
    await expect(semTitulo).rejects.toMatchObject(RECUSA.incoerente);
  });
});

describe('o título só abre com a última solicitação aprovada ou dispensada (P-07, RN-08)', () => {
  it.each([APROVADO, ABERTO, LIQUIDADO])(
    'pendente e %s → recusado (app, sistema e dono)',
    async (mudanca) => {
      const c = await cenaDeAprovacao();
      for (const contexto of [sessaoDe(c, c.usuarioId), { sistema: true }]) {
        await expect(
          comoApp(contexto, async (x) => mudarTitulo(c.tituloId, mudanca, x)),
        ).rejects.toMatchObject(RECUSA.abreSemAprovacao);
      }
      await expect(mudarTitulo(c.tituloId, mudanca, dono)).rejects.toMatchObject(RECUSA.abreSemAprovacao);
    },
  );

  it.each([ABERTO, `${LIQUIDADO}, aprovado_em = now()`])(
    'P-07: aprovada e %s → recusado (exige aprovado_em e passa por aberto)',
    async (mudanca) => {
      const c = await cenaDeAprovacao();
      await irAoNivelDois(c);
      const abrindo = na(c, c.carla, async (x) => {
        await carlaAprova(c, x);
        await mudarTitulo(c.tituloId, mudanca, x);
      });
      await expect(abrindo).rejects.toMatchObject(RECUSA.abreSemAprovacao);
    },
  );

  it('P-07: aprovado_em não se forja nem se troca fora da aprovação', async () => {
    const c = await cenaAprovada();
    for (const id of [c.tituloId, await inserirTituloDa(c)]) {
      for (const status of ['', `${LIQUIDADO}, `, `${CANCELADO}, `]) {
        await expect(mudarTitulo(id, `${status}aprovado_em = '2020-01-01'`, dono)).rejects.toMatchObject(
          RECUSA.aprovadoEm,
        );
      }
    }
  });

  it('P-07: liquidar e estornar o aprovado mantém a aprovação', async () => {
    const c = await cenaAprovada();
    await na(c, c.usuarioId, async (x) => {
      await baixarTodas(c.tituloId, x);
      await mudarTitulo(c.tituloId, LIQUIDADO, x);
    });
    await na(c, c.usuarioId, async (x) => {
      await estornarTodas(c.tituloId, x);
      await mudarTitulo(c.tituloId, ABERTO, x);
    });
    expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', aprovado: true, numero: 1 });
  });

  it.each(['pagar', 'receber'])('D61 a: %s que nunca entrou em alçada segue livre', async (tipo) => {
    const p = await pessoasDaAprovacao();
    const { id, parcelas } = await completoDa(p, { tipo });
    const [parcelaId = ''] = parcelas;
    await na(p, p.usuarioId, async (x) => baixarParcela(parcelaId, '100.00', x));
    expect((await situacaoDe(id)).titulo).toBe('liquidado');
    await na(p, p.usuarioId, async (x) => baixarParcela(parcelaId, '0', x));
    expect(await situacaoDe(id)).toMatchObject({ titulo: 'aberto', solicitacao: null });
  });

  it('RN-12: rejeitado não abre, com ou sem aprovado_em, nem liquida', async () => {
    const c = await cenaRejeitada();
    for (const mudanca of [ABERTO, APROVADO, LIQUIDADO]) {
      await expect(mudarTitulo(c.tituloId, mudanca, dono)).rejects.toMatchObject(RECUSA.abreSemAprovacao);
    }
  });
});

describe('voltar à aprovação: a aprovação antiga não serve de novo (M1, RN-10, D60 c)', () => {
  it('M1: aberto → aguardando → aberto na mesma transação → recusado e nada muda', async () => {
    const c = await cenaAprovada();
    const reuso = na(c, c.usuarioId, async (x) => {
      await mudarTitulo(c.tituloId, EM_APROVACAO, x);
      await mudarTitulo(c.tituloId, 'valor_total = 90000', x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    await expect(reuso).rejects.toMatchObject(RECUSA.voltaSemPendente);
    expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'aberto', aprovado: true, numero: 1 });
  });

  it('M1: título antes da solicitação → recusado; solicitação antes → passa e a antiga não libera', async () => {
    const c = await cenaAprovada();
    const nova = { ...c, numero: 2, motivo: 'alteracao' };
    const tituloAntes = na(c, c.usuarioId, async (x) => {
      await mudarTitulo(c.tituloId, EM_APROVACAO, x);
      await inserirSolicitacao(nova, x);
    });
    await expect(tituloAntes).rejects.toMatchObject(RECUSA.voltaSemPendente);
    await na(c, c.davi, async (x) => {
      await inserirSolicitacao(nova, x);
      await mudarTitulo(c.tituloId, `${EM_APROVACAO}, ${editadoPor(c.davi)}`, x);
    });
    expect(await situacaoDe(c.tituloId)).toEqual({ ...NO_NIVEL_1, numero: 2 });
    await expect(mudarTitulo(c.tituloId, APROVADO, dono)).rejects.toMatchObject(RECUSA.abreSemAprovacao);
  });

  it('M1: liquidado não volta à aprovação, nem com pendente', async () => {
    const c = await cenaAprovada();
    await na(c, c.usuarioId, async (x) => {
      await baixarTodas(c.tituloId, x);
      await mudarTitulo(c.tituloId, LIQUIDADO, x);
    });
    const voltando = na(c, c.usuarioId, async (x) => {
      await inserirSolicitacao({ ...c, numero: 2, motivo: 'alteracao' }, x);
      await mudarTitulo(c.tituloId, EM_APROVACAO, x);
    });
    await expect(voltando).rejects.toMatchObject(RECUSA.voltaSemPendente);
  });

  it('D60 d: aberto que passa a cair em regra: a 1ª solicitação é uma alteração', async () => {
    const p = await pessoasDaAprovacao();
    const tituloId = await inserirTituloDa(p);
    await na(p, p.davi, async (x) => {
      await inserirSolicitacao({ ...p, tituloId, motivo: 'alteracao' }, x);
      await mudarTitulo(tituloId, `${EM_APROVACAO}, ${editadoPor(p.davi)}`, x);
    });
    expect(await situacaoDe(tituloId)).toEqual(NO_NIVEL_1);
  });

  it('D60 c, D61 g: reiniciar e reaplicar substituem a pendente; as aprovações antigas não contam', async () => {
    const c = await cenaDeAprovacao();
    await irAoNivelDois(c);
    let atual = c.solicitacaoId;
    for (const [indice, motivo] of ['alteracao', 'reaplicacao'].entries()) {
      const numero = indice + 2;
      await na(c, c.usuarioId, async (x) => {
        await mudarSolicitacao(atual, `status = 'substituida'`, x);
        atual = await inserirSolicitacao({ ...c, numero, motivo }, x);
      });
      expect(await situacaoDe(c.tituloId)).toEqual({ ...NO_NIVEL_1, numero });
    }
    await expect(mudarSolicitacao(atual, 'nivel_atual = 2')).rejects.toMatchObject(RECUSA.nivel);
    const deNovo = na(c, c.ana, async (x) => decidir({ ...c, solicitacaoId: atual, usuarioId: c.ana }, x));
    await expect(deNovo).resolves.toBeUndefined();
  });
});

describe('dispensa (D60 d, D61 f)', () => {
  const dispensaDo = (c: Cena): { organizacaoId: string; tituloId: string; numero: number } => ({
    organizacaoId: c.organizacaoId,
    tituloId: c.tituloId,
    numero: 2,
  });

  it('D61 f: rejeitado fora de toda regra: nasce dispensada e o título abre sem aprovado_em', async () => {
    const c = await cenaRejeitada();
    await na(c, c.usuarioId, async (x) => {
      await inserirDispensa(dispensaDo(c), x);
      await mudarTitulo(c.tituloId, ABERTO, x);
    });
    expect(await situacaoDe(c.tituloId)).toEqual({
      titulo: 'aberto',
      aprovado: false,
      numero: 2,
      solicitacao: 'dispensada',
      nivel: null,
    });
  });

  it('RN-12: rejeitado ainda em regra: reenvio antes do título → em aprovação; sem ele → recusado', async () => {
    const c = await cenaRejeitada();
    await expect(
      na(c, c.usuarioId, async (x) => mudarTitulo(c.tituloId, EM_APROVACAO, x)),
    ).rejects.toMatchObject(RECUSA.voltaSemPendente);
    await na(c, c.usuarioId, async (x) => {
      await inserirSolicitacao({ ...c, numero: 2, motivo: 'reenvio' }, x);
      await mudarTitulo(c.tituloId, EM_APROVACAO, x);
    });
    expect(await situacaoDe(c.tituloId)).toEqual({ ...NO_NIVEL_1, numero: 2 });
  });

  it('D61 f: dispensa sem abrir o título → recusada no COMMIT; abrindo com aprovado_em → recusada', async () => {
    const c = await cenaRejeitada();
    await expect(na(c, c.usuarioId, async (x) => inserirDispensa(dispensaDo(c), x))).rejects.toMatchObject(
      RECUSA.incoerente,
    );
    const comData = na(c, c.usuarioId, async (x) => {
      await inserirDispensa(dispensaDo(c), x);
      await mudarTitulo(c.tituloId, APROVADO, x);
    });
    await expect(comData).rejects.toMatchObject(RECUSA.abreSemAprovacao);
  });

  it('D61 f: título que não está rejeitado não recebe solicitação que nasce dispensada', async () => {
    const c = await cenaAprovada();
    await expect(na(c, c.usuarioId, async (x) => inserirDispensa(dispensaDo(c), x))).rejects.toMatchObject(
      RECUSA.motivo,
    );
  });

  it('D60 d: em aprovação que sai de toda regra: dispensada e título aberto sem aprovado_em', async () => {
    const c = await cenaDeAprovacao();
    await na(c, c.davi, async (x) => {
      await mudarSolicitacao(c.solicitacaoId, `status = 'dispensada'`, x);
      await mudarTitulo(c.tituloId, `${ABERTO}, ${editadoPor(c.davi)}`, x);
    });
    expect(await situacaoDe(c.tituloId)).toMatchObject({
      titulo: 'aberto',
      aprovado: false,
      solicitacao: 'dispensada',
    });
  });
});

describe('cancelar em aprovação (RN-05, D57)', () => {
  it('RN-05: cancelado deixando a pendente → recusado no COMMIT (app, sistema e dono)', async () => {
    const c = await cenaDeAprovacao();
    const cancelar = async (x: Executor): Promise<void> => cancelarNa(c.tituloId, x);
    for (const contexto of [sessaoDe(c, c.usuarioId), { sistema: true }]) {
      await expect(comoApp(contexto, cancelar)).rejects.toMatchObject(RECUSA.incoerente);
    }
    await expect(comoDonoEmTransacao(cancelar)).rejects.toMatchObject(RECUSA.incoerente);
    expect(await situacaoDe(c.tituloId)).toEqual(NO_NIVEL_1);
  });

  it.each(['título', 'solicitação'])(
    'RN-05: título e solicitação cancelados no mesmo COMMIT, %s primeiro → passa',
    async (primeiro) => {
      const c = await cenaDeAprovacao();
      const passos = [
        async (x: Executor): Promise<void> => cancelarNa(c.tituloId, x),
        async (x: Executor): Promise<void> => mudarSolicitacao(c.solicitacaoId, `status = 'cancelada'`, x),
      ];
      if (primeiro === 'solicitação') passos.reverse();
      await na(c, c.usuarioId, async (x) => {
        for (const passo of passos) await passo(x);
      });
      expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'cancelado', solicitacao: 'cancelada' });
    },
  );

  it.each(['cancelada', 'substituida', 'dispensada'])(
    'D60: solicitação %s com o título ainda em aprovação → recusada no COMMIT',
    async (status) => {
      const c = await cenaDeAprovacao();
      await expect(
        na(c, c.usuarioId, async (x) => mudarSolicitacao(c.solicitacaoId, `status = '${status}'`, x)),
      ).rejects.toMatchObject(RECUSA.incoerente);
    },
  );

  it('RN-05: rejeitado e aprovado cancelam sem tocar na solicitação encerrada', async () => {
    for (const c of [await cenaRejeitada(), await cenaAprovada()]) {
      const { solicitacao } = await situacaoDe(c.tituloId);
      await cancelarTitulo(c.tituloId);
      expect(await situacaoDe(c.tituloId)).toMatchObject({ titulo: 'cancelado', solicitacao });
    }
  });
});

describe('apoio levarTituloA percorre o ciclo real', () => {
  it('rejeitado → reenvio → aprovado: solicitações coerentes e a versão sobe 1 por chamada', async () => {
    const id = await inserirTituloDa(await pessoasDaAprovacao());
    await levarTituloA(id, 'rejeitado');
    await levarTituloA(id, 'aguardando_aprovacao');
    await levarTituloA(id, 'aberto', '2026-12-16T12:00:00Z');
    const { rows } = await dono.query(
      `select s.numero, s.motivo, s.status, t.versao from solicitacoes_aprovacao s
         join titulos t on t.id = s.titulo_id where t.id = $1 order by s.numero`,
      [id],
    );
    expect(rows).toEqual([
      { numero: 1, motivo: 'alteracao', status: 'rejeitada', versao: 4 },
      { numero: 2, motivo: 'reenvio', status: 'aprovada', versao: 4 },
    ]);
  });
});
