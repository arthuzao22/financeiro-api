import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { dono, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { criarLogger } from '../../../infra/logger.js';
import { banco, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { ParcelaDaAgendaDto } from '../mappers/parcela.mapper.js';
import { ParcelaMapper } from '../mappers/parcela.mapper.js';
import { ParcelaDaAgendaSchema } from '../openapi/titulos.respostas.js';
import { AgendaDeParcelasRepository } from '../repositories/agenda-de-parcelas.repository.js';
import { ParcelasRepository } from '../repositories/parcelas.repository.js';
import { ReferenciasDoTituloRepository } from '../repositories/referencias-do-titulo.repository.js';
import { TitulosRepository } from '../repositories/titulos.repository.js';
import { ContaPrevistaAtivaRegra } from '../regras/conta-prevista-ativa.regra.js';
import { AgendamentoDeParcelaService } from '../services/agendamento-de-parcela.service.js';
import { AgendarParcelaValidator } from '../validators/agendar-parcela.validator.js';
import { type EmpresaDeConsulta, empresaDeConsulta, gravarTitulo } from './apoio-de-consultas.js';

/**
 * Apoio de PATCH /parcelas/:id/agendamento (S4.6, D55). O service vem montado como em
 * `src/composicao/titulos.ts`, com o relógio fixo (o "hoje" é do fuso da empresa, São Paulo).
 */

export const ROTA_DAS_PARCELAS = '/api/v1/parcelas';

/** 10/03/2027 12:00 em São Paulo (hoje dos cenários do finance-analyst). */
export const HOJE = '2027-03-10T15:00:00Z';

const SEM_ORIGEM = { ip: null, userAgent: null, requestId: null };
const validador = new AgendarParcelaValidator();

export function agendamentoEm(agora: string): AgendamentoDeParcelaService {
  return new AgendamentoDeParcelaService({
    banco,
    titulos: new TitulosRepository(),
    parcelas: new ParcelasRepository(),
    agenda: new AgendaDeParcelasRepository(),
    conta: new ContaPrevistaAtivaRegra(new ReferenciasDoTituloRepository()),
    fuso: new FusoDaEmpresaRepository(),
    mapper: new ParcelaMapper(),
    auditor: new Auditor(),
    logger: criarLogger('silent'),
    agora: () => new Date(agora),
  });
}

/** Agenda pelo service, com o corpo passando pelo validador da rota. */
export async function agendar(
  e: EmpresaDeConsulta,
  pedido: { readonly id: string; readonly corpo: object; readonly agora?: string },
): Promise<ParcelaDaAgendaDto> {
  const entrada = validador.validar(pedido.corpo);
  const servico = agendamentoEm(pedido.agora ?? HOJE);
  return servico.agendar({ ator: e.ator, id: pedido.id, entrada, origem: SEM_ORIGEM });
}

/** T1 do parecer: a pagar, aberto, R$ 1.000,00 em 3 (15/03, 15/04, 15/05), contas C1 a C4. */
export interface CenaDoAgendamento {
  readonly e: EmpresaDeConsulta;
  readonly tituloId: string;
  readonly p: readonly [string, string, string];
  readonly c: Readonly<Record<'C1' | 'C2' | 'C3' | 'C4', string>>;
}

export async function cenaDoAgendamento(): Promise<CenaDoAgendamento> {
  const e = await empresaDeConsulta();
  const outra = await empresaDeConsulta();
  const t1 = await gravarTitulo(e, {
    competencia: '2027-02-01',
    parcelas: [
      { valor: '333.33', vencimento: '2027-03-15' },
      { valor: '333.33', vencimento: '2027-04-15' },
      { valor: '333.34', vencimento: '2027-05-15' },
    ],
  });
  const [p1 = '', p2 = '', p3 = ''] = t1.parcelas;
  const c = {
    C1: await inserirConta({ organizacaoId: e.organizacaoId, saldoInicial: '5000.00' }),
    C2: await inserirConta({ organizacaoId: e.organizacaoId, saldoInicial: '1500.00' }),
    C3: await inserirConta({ organizacaoId: e.organizacaoId, ativo: false }),
    C4: await inserirConta({ organizacaoId: outra.organizacaoId }),
  };
  return { e, tituloId: t1.id, p: [p1, p2, p3], c };
}

const Gravado = z.object({
  parcela_versao: z.number(),
  titulo_versao: z.number(),
  data_programada: z.string().nullable(),
  conta_prevista_id: z.string().nullable(),
});

/** Versões e agendamento como estão no banco. */
export async function gravadaDa(parcelaId: string): Promise<z.infer<typeof Gravado>> {
  const { rows } = await dono.query(
    `select p.versao as parcela_versao, t.versao as titulo_versao,
            p.data_programada::text as data_programada, p.conta_prevista_id::text as conta_prevista_id
       from parcelas p join titulos t on t.id = p.titulo_id where p.id = $1`,
    [parcelaId],
  );
  return Gravado.parse(rows[0]);
}

const Auditoria = z.object({
  acao: z.string(),
  usuario_id: z.string().nullable(),
  antes: z.unknown(),
  depois: z.unknown(),
});

export async function auditoriasDaParcela(parcelaId: string): Promise<z.infer<typeof Auditoria>[]> {
  const { rows } = await dono.query(
    `select acao, usuario_id::text as usuario_id, antes, depois from auditoria_logs
      where entidade_tipo = 'parcela' and entidade_id = $1 order by created_at, id`,
    [parcelaId],
  );
  return z.array(Auditoria).parse(rows);
}

export async function saldoDa(contaId: string): Promise<string> {
  const { rows } = await dono.query(
    `select saldo_atual::text as saldo from contas_financeiras where id = $1`,
    [contaId],
  );
  return z.object({ saldo: z.string() }).parse(rows[0]).saldo;
}

export async function patchAgendamento(
  app: Express,
  sessao: SessaoWeb,
  pedido: { readonly id: string; readonly corpo: object; readonly chave?: string },
): Promise<Response> {
  return request(app)
    .patch(`${ROTA_DAS_PARCELAS}/${pedido.id}/agendamento`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', pedido.chave ?? novaChave('parcelas'))
    .send(pedido.corpo);
}

export const ParcelaResposta = z.object({ dados: ParcelaDaAgendaSchema.strict() }).strict();
