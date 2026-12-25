// S6.4e2 · encerrar o pedido de excesso da parcela liquidada (D74 e, D77 e), com o executor real.
import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { EstadoRepository } from '../../../infra/transicoes/estado.repository.js';
import { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import { TABELAS_COM_ESTADO } from '../../../infra/transicoes/tabelas-com-estado.js';
import { PedidosDeExcessoRepository } from '../repositories/pedidos-de-excesso.repository.js';
import { PedidosDeExcessoService } from '../services/pedidos-de-excesso.service.js';

/** O financeiro não tem `titulos.aprovar`: quem encerra é o sistema. */
const ator = Ator.doVinculo(
  { usuarioId: 'caio', organizacaoId: 'empresa', papel: 'financeiro' },
  ModulosAtivos.semAssinatura(),
);
const requisicao = { ip: null, userAgent: null, requestId: 'req' };

/** O service sobre a solicitação `s1`, gravada na versão 2; anota o que grava em `gravados`. */
function montar(): { readonly service: PedidosDeExcessoService; readonly gravados: unknown[] } {
  const gravados: unknown[] = [];
  const estados = new EstadoRepository(TABELAS_COM_ESTADO);
  estados.lerStatus = async () =>
    Promise.resolve({ status: 'pendente', organizacaoId: 'empresa', versao: 2 });
  estados.mudarStatus = async (_tx, alvo, { de, para }) =>
    Promise.resolve(void gravados.push([alvo.id, de, para]));
  const auditor = new Auditor();
  auditor.registrar = async (_tx, { acao, usuarioId }) =>
    Promise.resolve(void gravados.push([acao, usuarioId]));
  const outbox = new OutboxPublisher();
  outbox.publicar = async (_tx, { tipo, payload }) => Promise.resolve(void gravados.push([tipo, payload]));
  const executor = new ExecutorDeTransicao(estados, auditor, outbox);
  const service = new PedidosDeExcessoService({ pedidos: new PedidosDeExcessoRepository(), executor });
  return { service, gravados };
}

describe('PedidosDeExcessoService.encerrar', () => {
  it('cancela pelo sistema, com uma auditoria de quem liquidou e um evento', async () => {
    const { service, gravados } = montar();
    await service.encerrar(txInerte(), { pendente: { id: 's1', versao: 2 }, ator, requisicao });
    expect(gravados).toEqual([
      ['s1', 'pendente', 'cancelada'],
      ['aprovacao.cancelar', 'caio'],
      ['aprovacao.status_alterado', { acao: 'cancelar', de: 'pendente', para: 'cancelada' }],
    ]);
  });

  it('versão mudada desde a trava → 409, sem gravar', async () => {
    const { service, gravados } = montar();
    const encerrando = service.encerrar(txInerte(), { pendente: { id: 's1', versao: 1 }, ator, requisicao });
    await expect(encerrando).rejects.toMatchObject({ codigo: 'estado_alterado' });
    expect(gravados).toEqual([]);
  });
});
