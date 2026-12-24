// S5.6e · fumaça do resumo diário no Postgres real: job, tarefa e conferência dos níveis. Os cenários de borda
// ficam nos testes do QA.
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  montarLembretesDeAprovacao,
  type LembretesDeAprovacao,
} from '../../../composicao/lembretes-de-aprovacao.js';
import { Env } from '../../../config/env.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import { EnfileiradorEmMemoria } from '../../../infra/jobs/__tests__/enfileirador-em-memoria.js';
import type { PedidoDeJob } from '../../../infra/jobs/tarefa-da-fila.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import {
  banco,
  encerrarTudo,
  mudarStatusDaEmpresa,
  SEGREDO_COOKIE,
  suspenderVinculo,
} from '../../auth/__tests__/cenario-de-auth.js';
import { entregarDaSolicitacao, recebidasPor } from './apoio-de-avisos.js';
import { aprovar, mesa, ok, pendente } from './apoio-de-decisoes.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const env = Env.carregar({
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
  LOG_LEVEL: 'silent',
  COOKIE_SEGREDO: SEGREDO_COOKIE,
  WEB_ORIGEM: 'https://app.exemplo.test',
});

interface Bancada extends LembretesDeAprovacao {
  readonly enviados: Email[];
  /** Os pedidos da empresa: o job passa por todas as do banco de teste. */
  readonly pedidosDa: (empresa: string) => PedidoDeJob[];
}

function montar(): Bancada {
  const fila = new EnfileiradorEmMemoria();
  const enviados: Email[] = [];
  const enviador = {
    enviar: async (email: Email): Promise<void> => {
      enviados.push(email);
      await Promise.resolve();
    },
  };
  const base = { env, banco, logger: criarLogger('silent'), rastreador: new RastreadorEmMemoria() };
  const pecas = montarLembretesDeAprovacao(base, fila, { enviador });
  const pedidosDa = (empresa: string): PedidoDeJob[] =>
    fila.pedidos.filter(({ dados }) => dados.organizacaoId === empresa);
  return { ...pecas, enviados, pedidosDa };
}

const pessoasDos = (pedidos: readonly PedidoDeJob[]): unknown[] =>
  pedidos.map(({ dados }) => dados.usuarioId).sort();

/** O job passa por todas as empresas do banco de teste: o tempo cresce com os arquivos que rodaram antes. */
vi.setConfig({ testTimeout: 60_000 });

describe('S5.6e · resumo diário', () => {
  it('pede a quem pode decidir, envia relendo e a reexecução repete as mesmas chaves', async () => {
    const m = await mesa([[['ana', 'bia']], [['davi']]]);
    const { empresa } = m.ref;
    const p = await pendente(m, '9876.54');
    await pendente(m);
    const { job, tarefa, enviados, pedidosDa } = montar();

    await job.executar();
    const pedidos = pedidosDa(empresa);
    expect(pessoasDos(pedidos)).toEqual([m.ana.usuarioId, m.bia.usuarioId].sort());
    await job.executar();
    expect(new Set(pedidosDa(empresa).map(({ chaveUnica }) => chaveUnica)).size).toBe(2);

    await ok(aprovar(m, p.id, m.ana));
    for (const { dados } of pedidos) await tarefa.executar(dados);
    expect(enviados).toHaveLength(2);
    expect(enviados.map(({ para }) => para).sort()).toEqual([m.ana.email, m.bia.email].sort());
    for (const { assunto, texto } of enviados) {
      expect(assunto).toContain('1 título aguarda a sua aprovação');
      expect(texto).toContain('https://app.exemplo.test/aprovacoes');
      expect(texto).not.toContain('9876');
      expect(texto).not.toContain(p.t.descricao);
    }
  });

  it('pessoa de outra empresa e empresa suspensa concluem sem enviar', async () => {
    const [a, b] = [await mesa(), await mesa()];
    await pendente(a);
    const { job, tarefa, enviados, pedidosDa } = montar();
    await job.executar();
    const [pedido] = pedidosDa(a.ref.empresa);
    await tarefa.executar({ ...pedido?.dados, usuarioId: b.ana.usuarioId });
    await mudarStatusDaEmpresa(a.ref.empresa, 'suspensa');
    await tarefa.executar(pedido?.dados);
    expect(enviados).toEqual([]);

    const depois = montar();
    await depois.job.executar();
    expect(depois.pedidosDa(a.ref.empresa)).toEqual([]);
  });

  it('suspensão depois da abertura: o aviso de nível sem quem aprove sai uma vez', async () => {
    const m = await mesa([[['ana']]]);
    await pendente(m);
    await entregarDaSolicitacao(m.ref.empresa);
    expect(await recebidasPor([m.caio.usuarioId])).toEqual([]);

    await suspenderVinculo(m.ref.empresa, m.ana.usuarioId);
    const { job, pedidosDa } = montar();
    await job.executar();
    await job.executar();
    await entregarDaSolicitacao(m.ref.empresa);

    expect(pedidosDa(m.ref.empresa)).toEqual([]);
    expect(await recebidasPor([m.caio.usuarioId])).toMatchObject([
      { organizacaoId: m.ref.empresa, tipo: 'aprovacao_sem_aprovador', dados: { nivel: '1' } },
    ]);
  });
});
