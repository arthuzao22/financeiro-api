import { afterEach, describe, expect, it, vi } from 'vitest';
import { criarLogger } from '../../logger.js';
import { RastreadorEmMemoria } from '../../observabilidade/__tests__/rastreador-em-memoria.js';
import { uuidDaChave } from '../../ids/uuid-de-chave.js';
import { AgendadorDeJobs, FUSO_DOS_JOBS } from '../agendador-de-jobs.js';
import type { Job } from '../job.js';
import type { TarefaDaFila } from '../tarefa-da-fila.js';

type Trabalho = (lote?: readonly { id?: string; data: unknown }[]) => Promise<void>;

/** Estado do pg-boss falso: o que foi chamado e o trabalho registrado por fila. */
const boss = vi.hoisted(() => ({
  url: '',
  chamadas: new Array<string>(),
  trabalhos: new Map<string, Trabalho>(),
  ouvintes: new Map<string, (erro: unknown) => void>(),
  filas: new Map<string, unknown>(),
  enviados: new Array<{ fila: string; dados: unknown; opcoes: unknown }>(),
}));

// Nada de Postgres: o pg-boss é trocado por um registro do que o agendador pede.
vi.mock('pg-boss', () => ({
  default: vi.fn(function PgBossFalso(url: string) {
    boss.url = url;
    return {
      on: (evento: string, ouvinte: (erro: unknown) => void) => {
        boss.ouvintes.set(evento, ouvinte);
      },
      start: async () => {
        boss.chamadas.push('start');
        await Promise.resolve();
      },
      stop: async (opcoes: unknown) => {
        boss.chamadas.push(`stop ${JSON.stringify(opcoes)}`);
        await Promise.resolve();
      },
      createQueue: async (nome: string, opcoes?: unknown) => {
        boss.chamadas.push(`createQueue ${nome}`);
        boss.filas.set(nome, opcoes);
        await Promise.resolve();
      },
      send: async (fila: string, dados: unknown, opcoes: unknown) => {
        boss.enviados.push({ fila, dados, opcoes });
        await Promise.resolve();
        return null;
      },
      schedule: async (...argumentos: unknown[]) => {
        boss.chamadas.push(`schedule ${JSON.stringify(argumentos)}`);
        await Promise.resolve();
      },
      work: async (nome: string, trabalho: Trabalho) => {
        boss.chamadas.push(`work ${nome}`);
        boss.trabalhos.set(nome, trabalho);
        await Promise.resolve();
      },
    };
  }),
}));

afterEach(() => {
  boss.chamadas.length = 0;
  boss.trabalhos.clear();
  boss.ouvintes.clear();
  boss.filas.clear();
  boss.enviados.length = 0;
});

const RETENTATIVA = { tentativas: 3, intervaloSegundos: 150 };
const job = (nome: string, executar: Job['executar']): Job => ({
  nome,
  agenda: '0 5 * * *',
  retentativa: RETENTATIVA,
  executar,
});

function montar(): { agendador: AgendadorDeJobs; rastreador: RastreadorEmMemoria } {
  const rastreador = new RastreadorEmMemoria();
  return {
    agendador: new AgendadorDeJobs('postgres://migracao', criarLogger('silent'), rastreador),
    rastreador,
  };
}

describe('AgendadorDeJobs (pg-boss falso)', () => {
  it('usa a conexão recebida; iniciar cria a fila, agenda no fuso de Brasília e registra o trabalho', async () => {
    const { agendador } = montar();

    await agendador.iniciar([job('recorrencias.gerar', async () => Promise.resolve())]);

    expect(boss.url).toBe('postgres://migracao');
    expect(FUSO_DOS_JOBS).toBe('America/Sao_Paulo');
    expect(boss.chamadas).toEqual([
      'start',
      'createQueue recorrencias.gerar',
      'schedule ["recorrencias.gerar","0 5 * * *",{},{"tz":"America/Sao_Paulo","retryLimit":3,"retryDelay":150,"retryBackoff":true}]',
      'work recorrencias.gerar',
    ]);
  });

  it('o prazo do job, quando dado, vai na fila e no agendamento', async () => {
    const demorado = { ...job('demorado', async () => Promise.resolve()), prazoSegundos: 7200 };
    await montar().agendador.iniciar([demorado]);

    expect(boss.filas.get('demorado')).toEqual({
      name: 'demorado',
      ...OPCOES_DE_RETENTATIVA,
      expireInSeconds: 7200,
    });
    expect(boss.chamadas).toContain(
      'schedule ["demorado","0 5 * * *",{},{"tz":"America/Sao_Paulo","retryLimit":3,"retryDelay":150,"retryBackoff":true,"expireInSeconds":7200}]',
    );
  });

  it('o trabalho executa o job', async () => {
    const executar = vi.fn(async () => Promise.resolve('ok'));
    await montar().agendador.iniciar([job('a', executar)]);

    await boss.trabalhos.get('a')?.();

    expect(executar).toHaveBeenCalledOnce();
  });

  it('falha do job vai ao rastreador com { job } e é relançada (o pg-boss marca a falha e refaz)', async () => {
    const { agendador, rastreador } = montar();
    const erro = new Error('falhou');
    await agendador.iniciar([job('limpeza.diaria', async () => Promise.reject(erro))]);

    await expect(boss.trabalhos.get('limpeza.diaria')?.()).rejects.toBe(erro);

    expect(rastreador.erros).toEqual([{ erro, contexto: { job: 'limpeza.diaria' } }]);
  });

  it('job que dá certo não chama o rastreador', async () => {
    const { agendador, rastreador } = montar();
    await agendador.iniciar([job('a', async () => Promise.resolve())]);

    await boss.trabalhos.get('a')?.();

    expect(rastreador.erros).toEqual([]);
  });

  it('parar espera os jobs em curso (graceful e wait)', async () => {
    const { agendador } = montar();

    await agendador.parar();

    expect(boss.chamadas).toEqual(['stop {"graceful":true,"wait":true}']);
  });

  it('erro interno do pg-boss é só registrado (não derruba o processo)', () => {
    montar();

    expect(() => boss.ouvintes.get('error')?.(new Error('conexão caiu'))).not.toThrow();
  });
});

const OPCOES_DE_RETENTATIVA = { retryLimit: 3, retryDelay: 150, retryBackoff: true };

/** Tarefa que guarda os dados recebidos; com `erro`, falha. */
function tarefa(fila: string, erro?: Error): TarefaDaFila & { recebidos: unknown[] } {
  const recebidos: unknown[] = [];
  return {
    fila,
    retentativa: RETENTATIVA,
    recebidos,
    executar: async (dados: unknown) => {
      await Promise.resolve();
      if (erro !== undefined) throw erro;
      recebidos.push(dados);
    },
  };
}

describe('AgendadorDeJobs: filas sob demanda (TarefaDaFila, S1.4)', () => {
  it('iniciar cria a fila com a retentativa e registra o work de cada tarefa, antes dos jobs que enfileiram nelas', async () => {
    const { agendador } = montar();

    await agendador.iniciar(
      [job('a', async () => Promise.resolve())],
      [tarefa('auth.enviar-email'), tarefa('b')],
    );

    expect(boss.chamadas).toEqual([
      'start',
      'createQueue auth.enviar-email',
      'work auth.enviar-email',
      'createQueue b',
      'work b',
      'createQueue a',
      'schedule ["a","0 5 * * *",{},{"tz":"America/Sao_Paulo","retryLimit":3,"retryDelay":150,"retryBackoff":true}]',
      'work a',
    ]);
    expect(boss.filas.get('auth.enviar-email')).toEqual({
      name: 'auth.enviar-email',
      ...OPCOES_DE_RETENTATIVA,
    });
  });

  it('o work executa a tarefa com o data de cada item do lote, em ordem', async () => {
    const { agendador } = montar();
    const fila = tarefa('auth.enviar-email');
    await agendador.iniciar([], [fila]);

    await boss.trabalhos.get('auth.enviar-email')?.([{ data: { n: 1 } }, { data: { n: 2 } }]);

    expect(fila.recebidos).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it('falha da tarefa vai ao rastreador com { job: fila } e é relançada', async () => {
    const { agendador, rastreador } = montar();
    const erro = new Error('smtp fora');
    await agendador.iniciar([], [tarefa('auth.enviar-email', erro)]);

    await expect(boss.trabalhos.get('auth.enviar-email')?.([{ data: {} }])).rejects.toBe(erro);

    expect(rastreador.erros).toEqual([{ erro, contexto: { job: 'auth.enviar-email' } }]);
  });

  it('enfileirar manda com id determinístico da fila+chave, singletonKey e a retentativa da fila', async () => {
    const { agendador } = montar();
    await agendador.iniciar([], [tarefa('auth.enviar-email')]);
    const pedido = { fila: 'auth.enviar-email', dados: { tipo: 'redefinicao' }, chaveUnica: 'outbox:7' };

    await agendador.enfileirar(pedido);
    await agendador.enfileirar(pedido);

    expect(boss.enviados).toHaveLength(2);
    const [primeiro, segundo] = boss.enviados;
    expect(primeiro).toEqual({
      fila: 'auth.enviar-email',
      dados: { tipo: 'redefinicao' },
      opcoes: {
        id: uuidDaChave('auth.enviar-email:outbox:7'),
        singletonKey: 'outbox:7',
        ...OPCOES_DE_RETENTATIVA,
      },
    });
    expect(segundo).toEqual(primeiro);
  });

  it('enfileirar em fila sem tarefa registrada vai sem retentativa', async () => {
    const { agendador } = montar();
    await agendador.iniciar([]);

    await agendador.enfileirar({ fila: 'x', dados: {}, chaveUnica: 'k' });

    expect(boss.enviados[0]?.opcoes).toEqual({ id: uuidDaChave('x:k'), singletonKey: 'k' });
  });

  it('chaves diferentes dão ids diferentes', async () => {
    const { agendador } = montar();
    await agendador.iniciar([]);
    await agendador.enfileirar({ fila: 'x', dados: {}, chaveUnica: 'outbox:1' });
    await agendador.enfileirar({ fila: 'x', dados: {}, chaveUnica: 'outbox:2' });
    const [a, b] = boss.enviados.map((e) => JSON.stringify(e.opcoes));
    expect(a).not.toBe(b);
  });

  it('sem tarefas, iniciar se comporta como antes (só os jobs)', async () => {
    const { agendador } = montar();
    await agendador.iniciar([job('recorrencias.gerar', async () => Promise.resolve())]);
    expect(boss.chamadas).toEqual([
      'start',
      'createQueue recorrencias.gerar',
      'schedule ["recorrencias.gerar","0 5 * * *",{},{"tz":"America/Sao_Paulo","retryLimit":3,"retryDelay":150,"retryBackoff":true}]',
      'work recorrencias.gerar',
    ]);
    expect(boss.filas).toEqual(
      new Map([['recorrencias.gerar', { name: 'recorrencias.gerar', ...OPCOES_DE_RETENTATIVA }]]),
    );
  });
});

describe('AgendadorDeJobs: tentativas esgotadas (aoEsgotar, S7.3b)', () => {
  const comFim = (): { fim: ReturnType<typeof tarefa>; principal: TarefaDaFila } => {
    const fim = { ...tarefa('x.encerrar'), retentativa: { tentativas: 10, intervaloSegundos: 60 } };
    return { fim, principal: { ...tarefa('x'), aoEsgotar: fim } };
  };

  it('cria a fila de mortos antes da principal, que aponta para ela', async () => {
    const { agendador } = montar();
    await agendador.iniciar([], [comFim().principal]);
    expect(boss.chamadas).toEqual([
      'start',
      'createQueue x.encerrar',
      'work x.encerrar',
      'createQueue x.esgotados',
      'work x.esgotados',
      'createQueue x',
      'work x',
    ]);
    expect(boss.filas.get('x')).toEqual({
      name: 'x',
      ...OPCOES_DE_RETENTATIVA,
      deadLetter: 'x.esgotados',
    });
  });

  it('enfileirar também manda a fila de mortos: vale se a fila já existia sem ela', async () => {
    const { agendador } = montar();
    await agendador.iniciar([], [comFim().principal]);
    await agendador.enfileirar({ fila: 'x', dados: {}, chaveUnica: 'k' });
    expect(boss.enviados[0]?.opcoes).toMatchObject({ ...OPCOES_DE_RETENTATIVA, deadLetter: 'x.esgotados' });
  });

  it('o morto vira um job da outra fila, com os mesmos dados, a retentativa dela e um id só', async () => {
    const { agendador } = montar();
    await agendador.iniciar([], [comFim().principal]);
    const morto = { id: 'job-1', data: { importacaoId: 'i' } };
    await boss.trabalhos.get('x.esgotados')?.([morto]);
    await boss.trabalhos.get('x.esgotados')?.([morto]);
    const [um, outro] = boss.enviados;
    expect(um).toEqual({
      fila: 'x.encerrar',
      dados: { importacaoId: 'i' },
      opcoes: {
        id: uuidDaChave('x.encerrar:job-1'),
        singletonKey: 'job-1',
        retryLimit: 10,
        retryDelay: 60,
        retryBackoff: true,
      },
    });
    expect(outro).toEqual(um);
  });
});
