// S6.4d2 · encerrar a solicitação do título e os pedidos de excesso (D76 c), com o executor real.
import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { EstadoRepository } from '../../../infra/transicoes/estado.repository.js';
import { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { EventoDeDominio, RegistroDeAuditoria } from '../../../infra/transicoes/portas.js';
import { TABELAS_COM_ESTADO } from '../../../infra/transicoes/tabelas-com-estado.js';
import { SolicitacoesRepository } from '../repositories/solicitacoes.repository.js';
import { RegistroDaAbertura } from '../services/registro-da-abertura.js';
import { SolicitacoesService } from '../services/solicitacoes.service.js';

interface Cena {
  readonly normal: string | null;
  readonly excessos: readonly string[];
}

interface Montada {
  readonly service: SolicitacoesService;
  readonly auditorias: readonly RegistroDeAuditoria[];
  readonly eventos: readonly EventoDeDominio[];
}

function executorDe(auditorias: RegistroDeAuditoria[], eventos: EventoDeDominio[]): ExecutorDeTransicao {
  const estados = new EstadoRepository(TABELAS_COM_ESTADO);
  const lido = { status: 'pendente', organizacaoId: 'empresa', versao: 1 };
  estados.lerStatus = async () => Promise.resolve(lido);
  estados.lerStatusEmLote = async (_tx, _tabela, ids) =>
    Promise.resolve(new Map(ids.map((id) => [id, lido])));
  estados.mudarStatus = async () => Promise.resolve();
  estados.mudarStatusEmLote = async () => Promise.resolve();
  const auditor = new Auditor();
  auditor.registrar = async (_tx, registro) => Promise.resolve(void auditorias.push(registro));
  auditor.registrarLote = async (_tx, registros) => Promise.resolve(void auditorias.push(...registros));
  const outbox = new OutboxPublisher();
  outbox.publicar = async (_tx, evento) => Promise.resolve(void eventos.push(evento));
  outbox.publicarLote = async (_tx, lote) => Promise.resolve(void eventos.push(...lote));
  return new ExecutorDeTransicao(estados, auditor, outbox);
}

function montar({ normal, excessos }: Cena): Montada {
  const auditorias: RegistroDeAuditoria[] = [];
  const eventos: EventoDeDominio[] = [];
  const solicitacoes = new SolicitacoesRepository();
  solicitacoes.travarPendente = async () =>
    Promise.resolve(normal === null ? null : { id: normal, versao: 1 });
  solicitacoes.travarExcessosPendentes = async () =>
    Promise.resolve(excessos.map((id) => ({ id, versao: 1 })));
  const service = new SolicitacoesService({
    solicitacoes,
    executor: executorDe(auditorias, eventos),
    auditor: new Auditor(),
    abertura: new RegistroDaAbertura({ auditor: new Auditor(), outbox: new OutboxPublisher() }),
  });
  return { service, auditorias, eventos };
}

const PEDIDO = {
  tituloId: 'titulo',
  ator: Ator.doVinculo(
    { usuarioId: 'bia', organizacaoId: 'empresa', papel: 'financeiro' },
    ModulosAtivos.daAssinatura(['aprovacoes']),
  ),
  requisicao: { ip: null, userAgent: null, requestId: 'req' },
};

function conferir({ auditorias, eventos }: Montada, ids: readonly string[]): void {
  expect(auditorias.map(({ acao, entidadeId, usuarioId }) => [acao, entidadeId, usuarioId])).toEqual(
    ids.map((id) => ['aprovacao.cancelar', id, 'bia']),
  );
  expect(eventos.map(({ tipo, agregadoId, payload }) => [tipo, agregadoId, payload])).toEqual(
    ids.map((id) => [
      'aprovacao.status_alterado',
      id,
      { acao: 'cancelar', de: 'pendente', para: 'cancelada' },
    ]),
  );
}

describe('SolicitacoesService: encerrar com o título', () => {
  it.each<[string, Cena, string[]]>([
    ['só a normal', { normal: 's1', excessos: [] }, ['s1']],
    ['só os excessos', { normal: null, excessos: ['e1', 'e2'] }, ['e1', 'e2']],
    ['a normal e o excesso', { normal: 's1', excessos: ['e1'] }, ['s1', 'e1']],
    ['nada pendente', { normal: null, excessos: [] }, []],
  ])('cancelar, %s: uma auditoria e um evento por solicitação', async (_nome, cena, ids) => {
    const montada = montar(cena);
    await montada.service.cancelar(txInerte(), PEDIDO);
    conferir(montada, ids);
  });

  it('encerrarExcessos não toca na solicitação do título', async () => {
    const montada = montar({ normal: 's1', excessos: ['e1', 'e2'] });
    await montada.service.encerrarExcessos(txInerte(), PEDIDO);
    conferir(montada, ['e1', 'e2']);
  });
});
