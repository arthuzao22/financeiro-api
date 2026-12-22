import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { banco, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  type Cena,
  type CenaComTitulo,
  cenaT1,
  gravadoDo,
  iguais,
  ler,
  percentual,
  type Recusa,
  recusaDe,
} from './apoio-de-edicao.js';
import { ROTA, type Titulo, tituloDe } from './cenario-de-titulos.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { EstadoRepository } from '../../../infra/transicoes/estado.repository.js';
import { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { EventoDeDominio, PublicadorDeEventos } from '../../../infra/transicoes/portas.js';
import { TABELAS_COM_ESTADO } from '../../../infra/transicoes/tabelas-com-estado.js';
import { SolicitacoesRepository } from '../../aprovacoes/repositories/solicitacoes.repository.js';
import { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { TituloMapper } from '../mappers/titulo.mapper.js';
import { ParcelasRepository } from '../repositories/parcelas.repository.js';
import { TitulosRepository } from '../repositories/titulos.repository.js';
import { CancelamentoDeTituloService } from '../services/cancelamento-de-titulo.service.js';

/**
 * Apoio de POST /titulos/:id/cancelar (S4.7, D57). Massa do finance-analyst: T1 a pagar de
 * R$ 1.000,00 em 3 mensais desde 10/01/2027 (333,33 · 333,33 · 333,34), rateio 60% e 40%.
 */

export const MOTIVO = 'Lançado em duplicidade pelo operador';

export interface PedidoDeCancelamento {
  readonly id: string;
  readonly corpo: object;
  readonly chave?: string;
  readonly sessao?: SessaoWeb;
}

export async function cancelar(cena: Cena, pedido: PedidoDeCancelamento): Promise<Response> {
  const sessao = pedido.sessao ?? cena.ref.sessao;
  return request(cena.app)
    .post(`${ROTA}/${pedido.id}/cancelar`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', pedido.chave ?? novaChave('titulos'))
    .send(pedido.corpo);
}

/** Empresa nova com o T1 do parecer (R$ 1.000,00 em 3). */
export async function cenaDoCancelamento(): Promise<CenaComTitulo> {
  return cenaT1((ref) => ({
    parcelamento: iguais('1000.00', 3),
    rateio: percentual([ref.categorias[0], '60'], [ref.categorias[1], '40']),
  }));
}

/** O título como está agora (GET), para a versão atual depois de mudanças pelo banco. */
export async function atual(cena: Cena, id: string): Promise<Titulo> {
  return tituloDe(await ler(cena, id));
}

/** Cancelamento aceito na versão de `t`: 200, cancelado, motivo, versão +1 e GET igual. */
export async function cancelarOk(cena: CenaComTitulo, t: Titulo = cena.t): Promise<Titulo> {
  const resposta = await cancelar(cena, { id: t.id, corpo: { versao: t.versao, justificativa: MOTIVO } });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  const depois = tituloDe(resposta);
  expect(depois).toMatchObject({ status: 'cancelado', canceladoMotivo: MOTIVO, versao: t.versao + 1 });
  expect(depois.acoesPermitidas).toEqual([]);
  expect(await atual(cena, t.id)).toEqual(depois);
  return depois;
}

/** Cancelamento recusado: devolve o erro e prova que nada do título mudou. */
export async function cancelamentoRecusado(
  cena: CenaComTitulo,
  corpo: object,
  t: Titulo = cena.t,
): Promise<Recusa> {
  const antes = await gravadoDo(t.id);
  const resposta = await cancelar(cena, { id: t.id, corpo: { versao: t.versao, ...corpo } });
  expect(resposta.status, JSON.stringify(resposta.body)).toBeGreaterThanOrEqual(400);
  expect(await gravadoDo(t.id)).toEqual(antes);
  return recusaDe(resposta);
}

/** Eventos do outbox do título (sem os das parcelas). */
export async function eventosDoTitulo(id: string): Promise<unknown[]> {
  const { rows } = await dono.query<{ tipo: string; payload: unknown }>(
    'select tipo, payload from eventos_outbox where agregado_id = $1 order by id',
    [id],
  );
  return rows;
}

/** Quantas parcelas não canceladas um título cancelado tem (o invariante: zero). */
export async function canceladoComParcelaViva(id: string): Promise<boolean> {
  const { rows } = await dono.query<{ viva: boolean }>(
    `select exists (select 1 from titulos t join parcelas p on p.titulo_id = t.id
                     where t.id = $1 and t.status = 'cancelado' and p.status <> 'cancelada') as viva`,
    [id],
  );
  return rows[0]?.viva ?? true;
}

export const FALHA_FORCADA = 'falha forçada no meio do cancelamento';

/**
 * Outbox que grava o evento do título e falha no lote das parcelas: a falha cai depois do UPDATE
 * do título, da auditoria dele e do UPDATE das parcelas, ainda dentro da transação (C26).
 */
class OutboxQueFalhaNoLote implements PublicadorDeEventos<Tx> {
  private readonly real = new OutboxPublisher();

  async publicar(tx: Tx, evento: EventoDeDominio): Promise<void> {
    await this.real.publicar(tx, evento);
  }

  async publicarLote(tx: Tx, eventos: readonly EventoDeDominio[]): Promise<void> {
    await this.real.publicarLote(tx, eventos);
    throw new Error(FALHA_FORCADA);
  }
}

/** A montagem de `montarTitulos` (cancelamento), com o outbox que falha no lote das parcelas. */
export function cancelamentoQueFalha(): CancelamentoDeTituloService {
  const executor = new ExecutorDeTransicao(
    new EstadoRepository(TABELAS_COM_ESTADO),
    new Auditor(),
    new OutboxQueFalhaNoLote(),
  );
  return new CancelamentoDeTituloService({
    banco,
    titulos: new TitulosRepository(),
    parcelas: new ParcelasRepository(),
    executor,
    solicitacoes: new SolicitacoesService(new SolicitacoesRepository(), executor, new Auditor()),
    fuso: new FusoDaEmpresaRepository(),
    mapper: new TituloMapper(),
    agora: () => new Date(),
  });
}

/** O administrador da empresa da cena, como o middleware o monta. */
export function adminDa(cena: Cena): Ator {
  return Ator.doVinculo(
    { usuarioId: cena.ref.usuarioId, organizacaoId: cena.ref.empresa, papel: 'admin_empresa' },
    ModulosAtivos.semAssinatura(),
  );
}
