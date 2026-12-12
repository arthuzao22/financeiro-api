import { afterEach, describe, expect, it, vi } from 'vitest';
import { criarLogger } from '../../logger.js';
import { RastreadorEmMemoria } from '../../observabilidade/__tests__/rastreador-em-memoria.js';
import { AgendadorDeJobs, FUSO_DOS_JOBS } from '../agendador-de-jobs.js';
import type { Job } from '../job.js';

type Trabalho = () => Promise<void>;

/** Estado do pg-boss falso: o que foi chamado e o trabalho registrado por fila. */
const boss = vi.hoisted(() => ({
  url: '',
  chamadas: new Array<string>(),
  trabalhos: new Map<string, () => Promise<void>>(),
  ouvintes: new Map<string, (erro: unknown) => void>(),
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
      createQueue: async (nome: string) => {
        boss.chamadas.push(`createQueue ${nome}`);
        await Promise.resolve();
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
});

const job = (nome: string, executar: Job['executar']): Job => ({ nome, agenda: '0 5 * * *', executar });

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
      'schedule ["recorrencias.gerar","0 5 * * *",{},{"tz":"America/Sao_Paulo"}]',
      'work recorrencias.gerar',
    ]);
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
