// S8.4 · o pedido de geração, o destino do outbox, a tarefa e o job, sem banco.
import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { RecorrenciaAGerar } from '../../../domain/recorrencias/geracao-do-titulo.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { EnfileiradorEmMemoria } from '../../../infra/jobs/__tests__/enfileirador-em-memoria.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import type { EventoDeDominio } from '../../../infra/transicoes/portas.js';
import { EnfileirarGeracao } from '../eventos/enfileirar-geracao.destino.js';
import { GerarRecorrencias } from '../jobs/gerar-recorrencias.job.js';
import { GerarUmaRecorrencia } from '../jobs/gerar-uma-recorrencia.tarefa.js';
import type {
  ChaveDaRecorrencia,
  ConsultaAGerar,
  PosicaoAGerar,
} from '../repositories/recorrencias.repository.js';
import { PedidoDeGeracao } from '../services/pedido-de-geracao.js';

const uuid = (fim: number): string => `019b0000-0000-7000-8000-${String(fim).padStart(12, '0')}`;
const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const EMPRESA = uuid(1);
const tx = txInerte();

/** Como o Postgres recusa uma linha: a mensagem traz o que ela tinha. */
const erroDoBanco = (): Error =>
  Object.assign(new Error('Failing row contains (Aluguel da Zilda, 1500.00)'), {
    name: 'DatabaseError',
    code: '23514',
  });

function semDado(falha: unknown, mensagem: string): void {
  if (!(falha instanceof Error)) throw new Error('era para falhar');
  expect([falha.message, falha.cause]).toEqual([mensagem, undefined]);
  expect(falha.stack).not.toContain('Zilda');
}

const ATIVA: RecorrenciaAGerar & { id: string } = {
  id: uuid(3),
  status: 'ativa',
  frequencia: 'mensal',
  intervalo: null,
  diaDeReferencia: null,
  inicio: data('2027-01-20'),
  fim: null,
  ocorrenciasMax: null,
  ocorrenciasGeradas: 0,
  antecedenciaDias: 10,
  proximaData: data('2027-01-20'),
  bloqueio: null,
  atrasoLiberadoAte: null,
};

describe('PedidoDeGeracao', () => {
  const ator = Ator.doVinculo(
    { usuarioId: uuid(2), organizacaoId: EMPRESA, papel: 'financeiro' },
    ModulosAtivos.semAssinatura(),
  );
  const pedidosCom = async (
    troca: Partial<RecorrenciaAGerar>,
    hoje = '2027-01-10',
  ): Promise<EventoDeDominio[]> => {
    const eventos: EventoDeDominio[] = [];
    const publicar = async (_tx: unknown, evento: EventoDeDominio): Promise<void> => {
      eventos.push(evento);
      await Promise.resolve();
    };
    const pedido = new PedidoDeGeracao({ publicar });
    await pedido.pedir(tx, { ...ATIVA, ...troca }, { ator, hoje: data(hoje) });
    return eventos;
  };

  it('no primeiro dia do prazo e no atraso: um evento, só com ids', async () => {
    const evento = {
      organizacaoId: EMPRESA,
      tipo: 'recorrencia.a_gerar',
      agregadoTipo: 'recorrencia',
      agregadoId: ATIVA.id,
      payload: {},
    };
    expect(await pedidosCom({})).toEqual([evento]);
    expect(await pedidosCom({}, '2027-03-01')).toEqual([evento]);
  });

  it('um dia antes, parada, acabada ou com qualquer bloqueio: nenhum', async () => {
    expect(await pedidosCom({}, '2027-01-09')).toEqual([]);
    expect(await pedidosCom({ status: 'pausada' })).toEqual([]);
    expect(await pedidosCom({ status: 'encerrada', proximaData: null })).toEqual([]);
    expect(await pedidosCom({ bloqueio: { codigo: 'possivel_duplicidade' } })).toEqual([]);
    expect(await pedidosCom({ bloqueio: { codigo: 'cadastro_invalido' } })).toEqual([]);
  });
});

describe('recorrencia.a_gerar → recorrencias.gerar-uma', () => {
  const EVENTO = {
    id: 42n,
    organizacaoId: EMPRESA,
    tipo: 'recorrencia.a_gerar',
    agregadoTipo: 'recorrencia',
    agregadoId: ATIVA.id,
    payload: {},
  };

  it('vira um job com a chave do evento, e a tarefa entende os dados', async () => {
    const fila = new EnfileiradorEmMemoria();
    await new EnfileirarGeracao(fila).entregar(EVENTO);
    const dados = { organizacaoId: EMPRESA, id: ATIVA.id };
    expect(fila.pedidos).toEqual([{ fila: 'recorrencias.gerar-uma', dados, chaveUnica: 'outbox:42' }]);

    const geradas: ChaveDaRecorrencia[] = [];
    const gerar = async (chave: ChaveDaRecorrencia): Promise<void> => {
      geradas.push(chave);
      await Promise.resolve();
    };
    const tarefa = new GerarUmaRecorrencia({ gerar }, { tentativas: 3, intervaloSegundos: 60 });
    expect(tarefa.fila).toBe(fila.pedidos[0]?.fila);
    await tarefa.executar(fila.pedidos[0]?.dados);
    expect(geradas).toEqual([dados]);
    await expect(tarefa.executar({ id: 'x' })).rejects.toThrow();
    expect(geradas).toHaveLength(1);
  });

  it('a falha sai sem a mensagem do banco, nem em cause', async () => {
    const gerar = async (): Promise<void> => Promise.reject(erroDoBanco());
    const tarefa = new GerarUmaRecorrencia({ gerar }, { tentativas: 3, intervaloSegundos: 60 });
    const falha: unknown = await tarefa
      .executar({ organizacaoId: EMPRESA, id: ATIVA.id })
      .catch((e: unknown) => e);
    semDado(falha, 'recorrencias.gerar-uma: DatabaseError:23514');
  });

  it('sem empresa ou de outro agregado: erro permanente', async () => {
    const fila = new EnfileiradorEmMemoria();
    const destino = new EnfileirarGeracao(fila);
    const invalido = { name: 'EventoInvalido' };
    await expect(destino.entregar({ ...EVENTO, organizacaoId: null })).rejects.toMatchObject(invalido);
    await expect(destino.entregar({ ...EVENTO, agregadoTipo: 'titulo' })).rejects.toMatchObject(invalido);
    expect(fila.pedidos).toEqual([]);
  });
});

describe('job recorrencias.gerar', () => {
  const lista = (quantas: number): PosicaoAGerar[] =>
    Array.from({ length: quantas }, (_nada, indice) => ({
      id: uuid(100 + indice),
      organizacaoId: EMPRESA,
      proximaData: '2027-01-20',
    }));

  interface Bancada {
    readonly job: GerarRecorrencias;
    readonly geradas: string[];
    readonly consultas: ConsultaAGerar[];
    readonly rastreador: RastreadorEmMemoria;
    readonly log: string[];
  }

  function bancada(todas: readonly PosicaoAGerar[], falham: readonly string[] = []): Bancada {
    const geradas: string[] = [];
    const consultas: ConsultaAGerar[] = [];
    const rastreador = new RastreadorEmMemoria();
    const log: string[] = [];
    const job = new GerarRecorrencias({
      banco: { comSistema: async (operacao) => operacao(tx) },
      recorrencias: {
        aGerar: async (_tx, consulta) => {
          consultas.push(consulta);
          const desde = todas.findIndex(({ id }) => id === consulta.apos?.id) + 1;
          return Promise.resolve(todas.slice(desde, desde + consulta.quantas));
        },
      },
      geracao: {
        gerar: async ({ id }) => {
          geradas.push(id);
          if (falham.includes(id)) throw erroDoBanco();
          return Promise.resolve();
        },
      },
      logger: criarLogger('info', { write: (linha) => void log.push(linha) }),
      rastreador,
      agora: () => new Date('2027-01-10T08:00:00Z'),
      pagina: 2,
    });
    return { job, geradas, consultas, rastreador, log };
  }

  it('todo dia às 05h; lê em páginas, com um dia de folga para os outros fusos', async () => {
    const { job, geradas, consultas } = bancada(lista(4));
    expect([job.nome, job.agenda, job.prazoSegundos]).toEqual(['recorrencias.gerar', '0 5 * * *', 7200]);
    await job.executar();
    expect(geradas).toEqual([uuid(100), uuid(101), uuid(102), uuid(103)]);
    expect(consultas.map(({ apos }) => apos?.id ?? null)).toEqual([null, uuid(101), uuid(103)]);
    expect(consultas[0]?.ate.paraTexto()).toBe('2027-01-11');
  });

  it('a falha de uma não impede as outras; no fim o job falha, com log e rastreador só com ids', async () => {
    const { job, geradas, rastreador, log } = bancada(lista(3), [uuid(101)]);
    await expect(job.executar()).rejects.toThrow('recorrencias.gerar: 1 falha(s)');
    expect(geradas).toEqual([uuid(100), uuid(101), uuid(102)]);
    const contexto = { job: 'recorrencias.gerar', organizacaoId: EMPRESA, recorrenciaId: uuid(101) };
    expect(rastreador.erros.map((erro) => erro.contexto)).toEqual([contexto]);
    semDado(rastreador.erros[0]?.erro, 'recorrencias.gerar: DatabaseError:23514');
    const registrado = { ...contexto, nome: 'DatabaseError', codigo: '23514' };
    expect(log.map((linha): unknown => JSON.parse(linha))).toMatchObject([registrado]);
    expect(log.join('')).not.toContain('Zilda');
  });
});
