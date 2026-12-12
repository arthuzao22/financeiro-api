import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { criarLogger } from '../../logger.js';
import { RastreadorEmMemoria } from '../../observabilidade/__tests__/rastreador-em-memoria.js';
import { VarreduraPeriodica, type ControleDaVarredura } from '../varredura-periodica.js';

const INTERVALO = 1000;
const logger = criarLogger('silent');

/** Uma execução que só termina quando o teste mandar. */
function execucaoControlada(): {
  executar: () => Promise<void>;
  liberar: () => void;
  chamadas: () => number;
} {
  let chamadas = 0;
  let liberar = (): void => undefined;
  const executar = async (): Promise<void> => {
    chamadas += 1;
    return new Promise<void>((resolve) => {
      liberar = resolve;
    });
  };
  return {
    executar,
    liberar: () => {
      liberar();
    },
    chamadas: () => chamadas,
  };
}

describe('VarreduraPeriodica', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('só roda depois do primeiro intervalo e repete a cada intervalo', async () => {
    const executar = vi.fn(async () => Promise.resolve());
    const varredura = new VarreduraPeriodica(
      { nome: 'teste', intervaloMs: INTERVALO, executar },
      logger,
      new RastreadorEmMemoria(),
    );

    varredura.iniciar();
    await vi.advanceTimersByTimeAsync(INTERVALO - 1);
    expect(executar).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(executar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(INTERVALO * 2);
    expect(executar).toHaveBeenCalledTimes(3);

    await varredura.parar();
  });

  it('continua depois de uma falha (registrada no log) e para quando pedido', async () => {
    const executar = vi.fn().mockRejectedValueOnce(new Error('falhou')).mockResolvedValue(undefined);
    const erroNoLog = vi.spyOn(logger, 'error');
    const rastreador = new RastreadorEmMemoria();
    const varredura = new VarreduraPeriodica(
      { nome: 'teste', intervaloMs: INTERVALO, executar },
      logger,
      rastreador,
    );

    varredura.iniciar();
    await vi.advanceTimersByTimeAsync(INTERVALO * 2);
    expect(executar).toHaveBeenCalledTimes(2);
    expect(erroNoLog).toHaveBeenCalledWith(expect.objectContaining({ nome: 'teste' }), 'falha na varredura');
    expect(rastreador.erros).toHaveLength(1);
    expect(rastreador.erros[0]?.contexto).toEqual({ varredura: 'teste' });

    await varredura.parar();
    await vi.advanceTimersByTimeAsync(INTERVALO * 5);
    expect(executar).toHaveBeenCalledTimes(2);
    erroNoLog.mockRestore();
  });

  it('não sobrepõe rodadas: a próxima só é agendada depois que a anterior termina', async () => {
    const controle = execucaoControlada();
    const varredura = new VarreduraPeriodica(
      { nome: 'teste', intervaloMs: INTERVALO, executar: controle.executar },
      logger,
      new RastreadorEmMemoria(),
    );

    varredura.iniciar();
    await vi.advanceTimersByTimeAsync(INTERVALO * 50);
    expect(controle.chamadas()).toBe(1);

    controle.liberar();
    await vi.advanceTimersByTimeAsync(INTERVALO);
    expect(controle.chamadas()).toBe(2);

    controle.liberar();
    await varredura.parar();
  });

  it('parar() espera a rodada em curso terminar e não agenda outra', async () => {
    const controle = execucaoControlada();
    const varredura = new VarreduraPeriodica(
      { nome: 'teste', intervaloMs: INTERVALO, executar: controle.executar },
      logger,
      new RastreadorEmMemoria(),
    );
    varredura.iniciar();
    await vi.advanceTimersByTimeAsync(INTERVALO);
    expect(controle.chamadas()).toBe(1);

    let parou = false;
    const parando = varredura.parar().then(() => {
      parou = true;
    });
    await vi.advanceTimersByTimeAsync(INTERVALO * 3);
    expect(parou).toBe(false);

    controle.liberar();
    await parando;
    expect(parou).toBe(true);
    await vi.advanceTimersByTimeAsync(INTERVALO * 3);
    expect(controle.chamadas()).toBe(1);
  });

  it('parar() antes da primeira rodada cancela o agendamento', async () => {
    const executar = vi.fn(async () => Promise.resolve());
    const varredura = new VarreduraPeriodica(
      { nome: 'teste', intervaloMs: INTERVALO, executar },
      logger,
      new RastreadorEmMemoria(),
    );

    varredura.iniciar();
    await varredura.parar();
    await vi.advanceTimersByTimeAsync(INTERVALO * 3);

    expect(executar).not.toHaveBeenCalled();
  });

  it('executar recebe o controle: ativa() é true na rodada e vira false assim que parar() é chamado', async () => {
    const recebidos: ControleDaVarredura[] = [];
    let liberar = (): void => undefined;
    const executar = async (recebido: ControleDaVarredura): Promise<void> => {
      recebidos.push(recebido);
      await new Promise<void>((resolve) => {
        liberar = resolve;
      });
    };
    const varredura = new VarreduraPeriodica(
      { nome: 'teste', intervaloMs: INTERVALO, executar },
      logger,
      new RastreadorEmMemoria(),
    );
    varredura.iniciar();
    await vi.advanceTimersByTimeAsync(INTERVALO);
    expect(recebidos).toHaveLength(1);
    expect(recebidos[0]?.ativa()).toBe(true);

    const parando = varredura.parar();
    expect(recebidos[0]?.ativa()).toBe(false);
    liberar();
    await parando;
  });

  it('um laço longo que confere ativa() termina depois de parar() (como o outbox)', async () => {
    let voltas = 0;
    const executar = async (controle: ControleDaVarredura): Promise<void> => {
      while (controle.ativa()) {
        voltas += 1;
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 10);
        });
      }
    };
    const varredura = new VarreduraPeriodica(
      { nome: 'teste', intervaloMs: INTERVALO, executar },
      logger,
      new RastreadorEmMemoria(),
    );
    varredura.iniciar();
    await vi.advanceTimersByTimeAsync(INTERVALO + 50);
    const antes = voltas;
    expect(antes).toBeGreaterThan(1);

    const parando = varredura.parar();
    await vi.advanceTimersByTimeAsync(10);
    await parando;
    await vi.advanceTimersByTimeAsync(INTERVALO * 3);
    expect(voltas).toBeLessThanOrEqual(antes + 1);
  });
});
