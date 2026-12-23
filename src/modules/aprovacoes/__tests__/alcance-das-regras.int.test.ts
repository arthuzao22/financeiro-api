// P-49 (RN-09, D67 d): mover categoria ou centro de custo para fora do alcance de uma regra de aprovação,
// pelas rotas POST /categorias/:id/mover e POST /centros-custo/:id/mover, no Postgres real.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cancelarOk } from '../../titulos/__tests__/apoio-de-cancelamento.js';
import {
  contratarAprovacoes,
  desativarRegras,
  dispensado,
  recusaDoReenvio,
  SEM_REGRA,
  voltaParaAprovacao,
} from '../../titulos/__tests__/apoio-de-reenvio.js';
import {
  ALCANCE,
  avisosDeAlcance,
  entregarAlcance,
  eventosDeAlcance,
  idsDe,
  type MesaDaArvore,
  mesaDaArvore,
  mover,
  moverOk,
  naFolha,
  pendenteNaFolha,
  PRESO,
  quemRecebeu,
  recusaAoMover,
  regraCita,
  rejeitadoNaFolha,
  retratoDoNo,
  semSolicitacao,
} from './apoio-de-alcance.js';
import { destinoDe } from './apoio-de-avisos.js';
import { novaPessoa, retratoDo } from './apoio-de-decisoes.js';

afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const PRESOS = [
  ['aguardando', pendenteNaFolha],
  ['rejeitado', rejeitadoNaFolha],
] as const;

/** O que o administrador fez com a regra depois de o título cair nela. */
const MUDANCAS_NA_REGRA = [
  ['desativada', async (m: MesaDaArvore): Promise<unknown> => desativarRegras(m)],
  ['com outra categoria ou centro', async (m: MesaDaArvore): Promise<unknown> => regraCita(m, [m.vendas], 2)],
] as const;

describe.each(['categoria', 'centro_custo'] as const)('P-49 · mover %s', (especie) => {
  describe('financeiro, sem permissão das regras', () => {
    it.each(PRESOS)('com título %s: 422 no nó, no pai dele e para a raiz; nada muda', async (_s, lancar) => {
      const m = await mesaDaArvore(especie);
      const t = await lancar(m);
      const antes = await retratoDo(t.id);

      expect(await recusaAoMover(m, { por: m.fabio, id: m.folha })).toBe(PRESO);
      expect(await recusaAoMover(m, { por: m.fabio })).toBe(PRESO);
      expect(await recusaAoMover(m, { por: m.fabio, paiId: null })).toBe(PRESO);

      expect(await retratoDo(t.id)).toEqual(antes);
      expect(await eventosDeAlcance(m)).toEqual([]);
    });

    it('a brecha da segurança fechou: rejeitado, ele não move, e o reenvio volta para aprovação', async () => {
      const m = await mesaDaArvore(especie);
      const t = await rejeitadoNaFolha(m);
      expect(await recusaAoMover(m, { por: m.fabio })).toBe(PRESO);
      await voltaParaAprovacao(m, t);
    });

    it('sem título, ou só com aberto, a receber e cancelado: move, e os administradores são avisados', async () => {
      const [vazia, cheia] = [await mesaDaArvore(especie), await mesaDaArvore(especie)];
      expect((await naFolha(cheia, '4000.00')).status).toBe('aberto');
      expect((await naFolha(cheia, '9100.00', { tipo: 'receber' })).status).toBe('aberto');
      await cancelarOk({ ...cheia, t: await pendenteNaFolha(cheia, '9200.00') });

      for (const m of [vazia, cheia]) {
        expect(await moverOk(m, { por: m.fabio })).toBe(1);
        await entregarAlcance(m);
        const avisos = await avisosDeAlcance(m.caio, m.eva, m.fabio);
        expect(quemRecebeu(avisos)).toEqual(idsDe(m.caio, m.eva));
      }
    });

    it('título de outra empresa não conta, o nó dela é 404 e ninguém de lá é avisado', async () => {
      const [a, b] = [await mesaDaArvore(especie), await mesaDaArvore(especie)];
      await pendenteNaFolha(b);

      expect(await recusaAoMover(b, { por: a.fabio })).toMatch(/^404 /);
      expect(await moverOk(a, { por: a.fabio })).toBe(1);

      await entregarAlcance(a);
      expect(await avisosDeAlcance(b.caio, b.eva)).toEqual([]);
    });
  });

  describe('quem administra as regras', () => {
    it('admin move com título aguardando: os outros são avisados uma vez, ele não, e o título não muda', async () => {
      const m = await mesaDaArvore(especie);
      const outra = await novaPessoa(m, { papel: 'admin_empresa', extras: [] });
      const t = await pendenteNaFolha(m);
      const antes = await retratoDo(t.id);

      expect(await moverOk(m, { por: m.eva })).toBe(1);
      expect(await eventosDeAlcance(m)).toMatchObject([
        {
          agregadoTipo: especie,
          agregadoId: m.anuncios,
          payload: { autorId: m.eva.usuarioId, versao: 2 },
        },
      ]);
      await entregarAlcance(m);
      await Promise.all([entregarAlcance(m), entregarAlcance(m)]);

      const avisos = await avisosDeAlcance(m.caio, m.eva, outra, m.ana, m.fabio);
      expect(quemRecebeu(avisos)).toEqual(idsDe(m.caio, outra));
      const rotulo = especie === 'categoria' ? 'Categoria "Categoria"' : 'Centro de custo "Centro"';
      expect(avisos[0]).toMatchObject({
        organizacaoId: m.ref.empresa,
        titulo: `${rotulo} saiu do alcance de regra de aprovação`,
        dados: { destino: especie, destinoId: m.anuncios },
      });
      expect(await retratoDo(t.id)).toEqual(antes);
    });

    it('módulo desligado, com rejeitado: só o administrador move; aprovacoes.configurar volta com o módulo', async () => {
      const m = await mesaDaArvore(especie);
      const gestora = await novaPessoa(m, { papel: 'financeiro', extras: ['aprovacoes.configurar'] });
      await rejeitadoNaFolha(m);

      await contratarAprovacoes(m, false);
      expect(await recusaAoMover(m, { por: gestora })).toBe(PRESO);
      expect(await moverOk(m, { por: m.eva, id: m.folha })).toBe(1);
      expect(await moverOk(m, { por: m.eva, id: m.folha, paiId: m.anuncios, versao: 2 })).toBe(0);

      await contratarAprovacoes(m, true);
      expect(await moverOk(m, { por: gestora })).toBe(1);
    });

    it('módulo desligado, com aguardando: aprovacoes.configurar segue valendo (D64 e)', async () => {
      const m = await mesaDaArvore(especie);
      const gestora = await novaPessoa(m, { papel: 'financeiro', extras: ['aprovacoes.configurar'] });
      await pendenteNaFolha(m);
      await contratarAprovacoes(m, false);
      expect(await recusaAoMover(m, { por: m.fabio })).toBe(PRESO);
      expect(await moverOk(m, { por: gestora })).toBe(1);
    });

    it('admin move o rejeitado: o reenvio abre sem aprovação, e o outro admin foi avisado', async () => {
      const m = await mesaDaArvore(especie);
      const t = await rejeitadoNaFolha(m);
      expect(await moverOk(m, { por: m.eva })).toBe(1);
      await entregarAlcance(m);
      expect(quemRecebeu(await avisosDeAlcance(m.caio, m.eva))).toEqual(idsDe(m.caio));
      await dispensado(m, t);
    });
  });

  describe.each(MUDANCAS_NA_REGRA)('a regra ficou %s depois (D67 d)', (_mudanca, mudar) => {
    it.each(PRESOS)('título %s por ela: financeiro 422; admin move e avisa', async (_s, lancar) => {
      const m = await mesaDaArvore(especie);
      await lancar(m);
      await mudar(m);

      expect(await recusaAoMover(m, { por: m.fabio })).toBe(PRESO);
      expect(await moverOk(m, { por: m.eva, paiId: null })).toBe(1);
      await entregarAlcance(m);
      expect(quemRecebeu(await avisosDeAlcance(m.caio, m.eva))).toEqual(idsDe(m.caio));
    });

    it('sem título preso: o financeiro move, sem aviso', async () => {
      const m = await mesaDaArvore(especie);
      await cancelarOk({ ...m, t: await pendenteNaFolha(m) });
      await mudar(m);
      expect(await moverOk(m, { por: m.fabio, paiId: null })).toBe(0);
    });

    it('folha citada no retrato segue coberta: move sem aviso, e o reenvio não abre', async () => {
      const m = await mesaDaArvore(especie);
      await regraCita(m, [m.marketing, m.folha], 2);
      const t = await rejeitadoNaFolha(m);
      await desativarRegras(m);
      expect(await moverOk(m, { por: m.fabio, paiId: null })).toBe(0);
      expect(await recusaDoReenvio(m, t)).toBe(SEM_REGRA);
    });
  });

  it('aguardando sem solicitação: não quebra; a regra ativa barra e a desativada não', async () => {
    const m = await mesaDaArvore(especie);
    await semSolicitacao(await pendenteNaFolha(m));
    expect(await recusaAoMover(m, { por: m.fabio })).toBe(PRESO);
    await desativarRegras(m);
    expect(await moverOk(m, { por: m.fabio })).toBe(0);
  });

  describe('nada sai do alcance, com título aguardando: o financeiro move sem aviso', () => {
    it('dentro do mesmo ramo, ida e volta, e outro nó entrando no alcance', async () => {
      const m = await mesaDaArvore(especie);
      await pendenteNaFolha(m);
      const por = m.fabio;
      expect(await moverOk(m, { por, id: m.folha, paiId: m.marketing })).toBe(0);
      expect(await moverOk(m, { por, id: m.folha, paiId: m.anuncios, versao: 2 })).toBe(0);
      expect(await moverOk(m, { por, id: m.vendas, paiId: m.marketing })).toBe(0);
    });

    it('regra que cita o próprio nó, e regra que não limita', async () => {
      const [citada, semLimite] = [await mesaDaArvore(especie), await mesaDaArvore(especie)];
      await regraCita(citada, [citada.marketing, citada.anuncios], 2);
      await regraCita(semLimite, [], 2);
      for (const m of [citada, semLimite]) {
        await pendenteNaFolha(m);
        expect(await moverOk(m, { por: m.fabio })).toBe(0);
      }
    });
  });

  it('regra ativa que cita também a folha: o título dela não barra, mas o resto que saiu avisa', async () => {
    const m = await mesaDaArvore(especie);
    await regraCita(m, [m.marketing, m.folha], 2);
    await pendenteNaFolha(m);
    expect(await moverOk(m, { por: m.fabio })).toBe(1);
  });

  it('ciclo, versão velha e o mesmo pai seguem com a resposta de antes, sem evento', async () => {
    const m = await mesaDaArvore(especie);
    expect(await recusaAoMover(m, { por: m.eva, paiId: m.anuncios })).toBe(`422 ${especie}_ciclo`);
    expect(await recusaAoMover(m, { por: m.eva, versao: 9 })).toMatch(/^409 /);
    const antes = await retratoDoNo(m);
    expect((await mover(m, { por: m.eva, paiId: m.marketing })).status).toBe(200);
    expect(await retratoDoNo(m)).toEqual(antes);
  });

  it('falha depois de publicar desfaz tudo; repetir com a mesma chave publica uma vez', async () => {
    const m = await mesaDaArvore(especie);
    const antes = await retratoDoNo(m);
    const publicar = vi
      .spyOn(OutboxPublisher.prototype, 'publicar')
      .mockImplementation(async (tx, evento) => {
        await new OutboxPublisher().publicarLote(tx, [evento]);
        throw new Error('falha de teste');
      });
    expect((await mover(m, { por: m.eva })).status).toBe(500);
    expect(publicar).toHaveBeenCalledTimes(1);
    publicar.mockRestore();
    expect(await retratoDoNo(m)).toEqual(antes);

    const chave = novaChave('p49');
    expect((await mover(m, { por: m.eva, chave })).status).toBe(200);
    expect((await mover(m, { por: m.eva, chave })).status).toBe(200);
    expect(await eventosDeAlcance(m)).toHaveLength(1);
  });

  it('evento com o destino de outra empresa: erro permanente, e ninguém das duas é avisado', async () => {
    const [a, b] = [await mesaDaArvore(especie), await mesaDaArvore(especie)];
    await moverOk(b, { por: b.eva });
    const [evento] = await eventosDeAlcance(b);
    if (evento === undefined) throw new Error('o evento não foi publicado');
    const entrega = destinoDe(ALCANCE).entregar({ ...evento, organizacaoId: a.ref.empresa });
    await expect(entrega).rejects.toMatchObject({ name: 'DestinoForaDaEmpresa' });
    expect(await avisosDeAlcance(a.caio, a.eva, b.caio, b.eva)).toEqual([]);
  });
});
