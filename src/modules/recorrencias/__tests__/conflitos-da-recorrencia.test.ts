import { beforeEach, describe, expect, it } from 'vitest';
import { criarLogger } from '../../../infra/logger.js';
import {
  exigirGravada,
  gravandoSemCorrida,
  RECUSAS_POR_CORRIDA,
} from '../services/conflitos-da-recorrencia.js';

/** O erro do Postgres como o Prisma 7 com o adapter-pg entrega. */
const doBanco = (causa: object): Error =>
  Object.assign(new Error('falha do banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: causa } },
  });

const logs: string[] = [];
const logger = criarLogger('info', { write: (linha: string) => logs.push(linha) });
beforeEach(() => {
  logs.length = 0;
});

const falhando = async (erro: Error): Promise<unknown> =>
  gravandoSemCorrida({ logger, recorrenciaId: 'r1' }, async () => Promise.reject(erro)).catch(
    (recebido: unknown) => recebido,
  );

describe('gravandoSemCorrida', () => {
  it.each([...RECUSAS_POR_CORRIDA])('%s → 409 estado_alterado, com aviso no log', async (originalMessage) => {
    const erro = await falhando(doBanco({ originalCode: '42501', originalMessage }));
    expect(erro).toMatchObject({ status: 409, codigo: 'estado_alterado', detalhes: {} });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain(originalMessage);
    expect(logs[0]).toContain('r1');
  });

  it('a vigência que outro gravou → 422 recorrencia_vigencia_repetida', async () => {
    const constraint = { index: 'recorrencia_valores_vigencia_uk' };
    const erro = await falhando(doBanco({ originalCode: '23505', constraint }));
    expect(erro).toMatchObject({ status: 422, codigo: 'recorrencia_vigencia_repetida' });
  });

  it('defeito nosso passa como veio: editor não registrado, outro índice e RLS', async () => {
    const defeitos = [
      {
        originalCode: '42501',
        originalMessage: 'recorrencias: mudar campo sensível exige registrar o editor',
      },
      { originalCode: '42501', originalMessage: 'new row violates row-level security policy' },
      { originalCode: '23505', constraint: { index: 'recorrencia_rateios_destino_uk' } },
    ].map(doBanco);
    for (const defeito of defeitos) expect(await falhando(defeito)).toBe(defeito);
    expect(logs).toEqual([]);
  });
});

it('o UPDATE que não achou a versão lida → 409', () => {
  expect(() => {
    exigirGravada(false);
  }).toThrow(expect.objectContaining({ codigo: 'estado_alterado' }));
});
