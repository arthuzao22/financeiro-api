// S8.3c · estados e próxima data com os repositórios falsos: o que vai ao executor, o fuso e o teto das puladas.
import { describe, expect, it, vi } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { encargosAGravar } from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Banco } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type {
  EventoDeDominio,
  MudancaDeStatus,
  RegistroDeAuditoria,
} from '../../../infra/transicoes/portas.js';
import { EstadoRepository } from '../../../infra/transicoes/estado.repository.js';
import { TABELAS_COM_ESTADO } from '../../../infra/transicoes/tabelas-com-estado.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { RecorrenciaMapper } from '../mappers/recorrencia.mapper.js';
import { RecorrenciaRateiosRepository } from '../repositories/recorrencia-rateios.repository.js';
import { RecorrenciaValoresRepository } from '../repositories/recorrencia-valores.repository.js';
import { RecorrenciasRepository } from '../repositories/recorrencias.repository.js';
import { EscritaEmRecorrenciaService } from '../services/escrita-em-recorrencia.service.js';
import { EstadosDaRecorrenciaService } from '../services/estados-da-recorrencia.service.js';
import { LeituraDeRecorrencias, type RecorrenciaCompleta } from '../services/leitura-de-recorrencias.js';
import { ProximaDataDaRecorrenciaService } from '../services/proxima-data-da-recorrencia.service.js';
import { PedidoDeGeracao } from '../services/pedido-de-geracao.js';
import { VisaoDeRecorrencias } from '../services/visao-de-recorrencias.js';

const uuid = (fim: number): string => `019b0000-0000-7000-8000-${String(fim).padStart(12, '0')}`;
const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const [EMPRESA, ANA, ID] = [uuid(1), uuid(2), uuid(3)];
const ator = Ator.doVinculo(
  { usuarioId: ANA, organizacaoId: EMPRESA, papel: 'financeiro' },
  ModulosAtivos.semAssinatura(),
);
const pedido = { ator, id: ID, origem: { ip: null, userAgent: null, requestId: null } };

const PAUSADA: RecorrenciaCompleta = {
  id: ID,
  tipo: 'pagar',
  status: 'pausada',
  pessoa: { id: uuid(6), nome: 'Imobiliária' },
  descricao: 'Aluguel',
  contaPrevistaId: null,
  competencia: 'mes_do_vencimento',
  encargos: encargosAGravar(null),
  frequencia: 'personalizada',
  intervalo: { unidade: 'dias', quantidade: 1 },
  diaDeReferencia: null,
  inicio: data('2026-12-31'),
  fim: null,
  ocorrenciasMax: null,
  ocorrenciasGeradas: 0,
  antecedenciaDias: 0,
  proximaData: data('2026-12-31'),
  bloqueio: null,
  duplicidadeConfirmadaPor: null,
  atrasoLiberadoAte: null,
  criadaEm: new Date('2026-12-01T12:00:00Z'),
  versao: 4,
  rateio: [],
  valores: [
    {
      id: uuid(4),
      recorrenciaId: ID,
      valor: Dinheiro.deTexto('100.00'),
      vigenteDesde: data('2026-12-31'),
    },
  ],
};

interface Bancada {
  /** O que foi ao banco como liberação do atraso. */
  readonly liberadasAte: () => string[];
  readonly mudancas: MudancaDeStatus[];
  readonly auditados: RegistroDeAuditoria[];
  /** O que saiu para o outbox, fora as transições. */
  readonly eventos: EventoDeDominio[];
  readonly estados: EstadosDaRecorrenciaService;
  readonly proximaData: ProximaDataDaRecorrenciaService;
}

/** O executor é o real, sobre portas falsas. */
function bancada(
  agora: string,
  troca: Partial<RecorrenciaCompleta> = {},
  fusoDaEmpresa = 'America/Sao_Paulo',
): Bancada {
  const gravada = { ...PAUSADA, ...troca };
  const { status, versao } = gravada;
  const mudancas: MudancaDeStatus[] = [];
  const auditados: RegistroDeAuditoria[] = [];
  const eventos: EventoDeDominio[] = [];
  const banco = new Banco('postgresql://inerte:1/nenhum');
  vi.spyOn(banco, 'comTenant').mockImplementation(async (_ator, operacao) => operacao(txInerte()));
  const fuso = new FusoDaEmpresaRepository();
  vi.spyOn(fuso, 'ler').mockResolvedValue(fusoDaEmpresa);
  const recorrencias = new RecorrenciasRepository();
  vi.spyOn(recorrencias, 'travar').mockResolvedValue({ versao, status });
  vi.spyOn(recorrencias, 'avancarProximaData').mockResolvedValue(true);
  const liberar = vi.spyOn(recorrencias, 'liberarAtraso').mockResolvedValue(true);
  const leitura = new LeituraDeRecorrencias({
    recorrencias,
    rateios: new RecorrenciaRateiosRepository(),
    valores: new RecorrenciaValoresRepository(),
  });
  vi.spyOn(leitura, 'completa').mockResolvedValue(gravada);
  const auditor = {
    registrar: async (_tx: unknown, registro: RegistroDeAuditoria): Promise<void> => {
      auditados.push(registro);
      await Promise.resolve();
    },
    registrarLote: async (): Promise<void> => Promise.reject(new Error('um registro por vez')),
  };
  const linhas = new EstadoRepository(TABELAS_COM_ESTADO);
  vi.spyOn(linhas, 'lerStatus').mockResolvedValue({ status, versao, organizacaoId: EMPRESA });
  vi.spyOn(linhas, 'mudarStatus').mockImplementation(async (_tx, _alvo, mudanca) => {
    mudancas.push(mudanca);
    await Promise.resolve();
  });
  const outbox = {
    publicar: async (): Promise<void> => Promise.resolve(),
    publicarLote: async (): Promise<void> => Promise.resolve(),
  };
  const publicar = async (_tx: unknown, evento: EventoDeDominio): Promise<void> => {
    eventos.push(evento);
    await Promise.resolve();
  };
  const comum = {
    banco,
    recorrencias,
    escrita: new EscritaEmRecorrenciaService({ recorrencias, leitura, auditor }),
    executor: new ExecutorDeTransicao(linhas, auditor, outbox),
    mapper: new RecorrenciaMapper(),
    geracao: new PedidoDeGeracao({ publicar }),
    visao: new VisaoDeRecorrencias({ fuso, agora: () => new Date(agora) }),
  };
  return {
    liberadasAte: () => liberar.mock.calls.map(([, { ate }]) => ate.paraTexto()),
    mudancas,
    auditados,
    eventos,
    estados: new EstadosDaRecorrenciaService(comum),
    proximaData: new ProximaDataDaRecorrenciaService(comum),
  };
}

describe('retomar', () => {
  it('o hoje é o do fuso da empresa: às 02h UTC ainda é o dia marcado, e nada foi pulado', async () => {
    const { estados, mudancas } = bancada('2027-01-01T02:00:00Z');
    const retomada = await estados.retomar({ ...pedido, entrada: { versao: 4 } });
    expect([retomada.datasPuladas, retomada.haMais]).toEqual([[], false]);
    expect(mudancas).toMatchObject([{ para: 'ativa', versao: 4, campos: { proxima_data: '2026-12-31' } }]);
  });

  it('devolve as 100 primeiras puladas e avisa que há mais', async () => {
    const exatas = await bancada('2027-04-10T12:00:00Z').estados.retomar({
      ...pedido,
      entrada: { versao: 4 },
    });
    expect([exatas.datasPuladas.length, exatas.haMais]).toEqual([100, false]);
    const { estados, mudancas, auditados } = bancada('2027-04-11T12:00:00Z');
    const { datasPuladas, haMais } = await estados.retomar({ ...pedido, entrada: { versao: 4 } });
    expect([datasPuladas.length, datasPuladas[0], datasPuladas.at(-1), haMais]).toEqual([
      100,
      '2026-12-31',
      '2027-04-09',
      true,
    ]);
    expect(mudancas).toMatchObject([{ campos: { proxima_data: '2027-04-11' } }]);
    const depois = {
      datas_puladas: datasPuladas,
      ha_mais: true,
      ultima_data_pulada: '2027-04-10',
      total_de_puladas: 101,
    };
    expect(auditados).toMatchObject([{ antes: { proxima_data: '2026-12-31' }, depois }]);
  });

  it('sem data, nada é gravado nem auditado', async () => {
    const { estados, mudancas, auditados } = bancada('2027-01-05T12:00:00Z', { fim: data('2027-01-04') });
    const retomada = estados.retomar({ ...pedido, entrada: { versao: 4 } });
    await expect(retomada).rejects.toMatchObject({ codigo: 'recorrencia_sem_proxima_data' });
    expect([mudancas, auditados]).toEqual([[], []]);
  });

  it('a receber e ativa com data vencida: a máquina recusa antes de pedir justificativa', async () => {
    const { estados } = bancada('2027-01-05T12:00:00Z', { status: 'ativa', tipo: 'receber' });
    const retomada = estados.retomar({ ...pedido, entrada: { versao: 4 } });
    await expect(retomada).rejects.toMatchObject({ codigo: 'transicao_invalida' });
  });
});

it('pular a última: o sistema encerra, e as duas auditorias levam a pessoa', async () => {
  const ultima = { status: 'ativa', fim: data('2026-12-31') } as const;
  const { proximaData, mudancas, auditados } = bancada('2026-12-31T12:00:00Z', ultima);
  const entrada = { versao: 4, data: data('2026-12-31'), justificativa: 'O contrato acabou' };
  await proximaData.pular({ ...pedido, entrada });
  expect(mudancas).toMatchObject([{ de: 'ativa', para: 'encerrada', campos: { proxima_data: null } }]);
  expect(auditados).toMatchObject([
    { acao: 'recorrencia.encerrar', usuarioId: ANA, depois: { origem: 'sistema' } },
    {
      acao: 'recorrencia.pular_data',
      usuarioId: ANA,
      depois: { data: '2026-12-31', justificativa: 'O contrato acabou' },
    },
  ]);
});

it('D117 i: pede a geração só se, depois da escrita, está ativa e no prazo', async () => {
  const pedida = [
    {
      organizacaoId: EMPRESA,
      tipo: 'recorrencia.a_gerar',
      agregadoTipo: 'recorrencia',
      agregadoId: ID,
      payload: {},
    },
  ];
  const noDia = '2026-12-31T12:00:00Z';
  const entrada = { versao: 4 };
  // O apoio relê a recorrência como foi dada: aqui, já no estado de depois.
  const ativa = bancada(noDia, { status: 'ativa' });
  const decisao = { ...entrada, data: data('2026-12-31'), justificativa: 'Já foi pago por fora' };
  await ativa.proximaData.pular({ ...pedido, entrada: decisao });
  expect(ativa.eventos).toEqual(pedida);
  const parada = bancada(noDia);
  await parada.estados.cancelar({ ...pedido, entrada });
  expect(parada.eventos).toEqual([]);
  const cedo = bancada('2026-12-30T12:00:00Z', { status: 'ativa' });
  await cedo.proximaData.pular({ ...pedido, entrada: decisao });
  expect(cedo.eventos).toEqual([]);
});

it('D121 c: pular as atrasadas devolve e audita as 100 primeiras, e avisa que há mais', async () => {
  const bloqueio = { codigo: 'atraso_a_conferir', desde: new Date('2027-01-31T08:00:00Z') };
  const { proximaData, auditados } = bancada('2027-04-11T12:00:00Z', { status: 'ativa', bloqueio });
  const entrada = { versao: 4, justificativa: 'Foram pagas por fora' };
  const { datasPuladas, haMais } = await proximaData.pularAtrasadas({ ...pedido, entrada });
  expect([datasPuladas.length, datasPuladas.at(-1), haMais]).toEqual([100, '2027-04-09', true]);
  expect(auditados).toMatchObject([
    {
      acao: 'recorrencia.pular_atrasadas',
      depois: { datasPuladas, haMais: true, ultimaDataPulada: '2027-04-10', totalDePuladas: 101 },
    },
  ]);
});

it.each([
  ['Pacific/Kiritimati', '2027-03-02T12:00:00Z', '2027-03-03'],
  ['Pacific/Pago_Pago', '2027-03-03T05:00:00Z', '2027-03-02'],
])('D121 b: em %s, às %s, libera até %s, o hoje da empresa', async (fuso, agora, ate) => {
  const bloqueio = { codigo: 'atraso_a_conferir', desde: new Date('2027-02-01T08:00:00Z') };
  const { proximaData, liberadasAte } = bancada(agora, { status: 'ativa', bloqueio }, fuso);
  await proximaData.gerarAtrasadas({ ...pedido, entrada: { versao: 4 } });
  expect(liberadasAte()).toEqual([ate]);
});
