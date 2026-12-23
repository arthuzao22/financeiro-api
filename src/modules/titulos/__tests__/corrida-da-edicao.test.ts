import { beforeEach, describe, expect, it } from 'vitest';
import { criarLogger } from '../../../infra/logger.js';
import { ErroConflito } from '../../../shared/errors/index.js';
import { gravandoSemCorrida, RECUSAS_POR_CORRIDA } from '../services/conflitos-do-titulo.js';
import { avisosDe } from './avisos-do-log.js';

/** O erro do Postgres como o Prisma 7 com o adapter-pg entrega. */
const doAdapter = (originalCode: string, originalMessage?: string): Error =>
  Object.assign(new Error('falha do banco'), {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { originalCode, originalMessage } } },
  });

const logs: string[] = [];
const logger = criarLogger('info', { write: (linha: string) => logs.push(linha) });
const gravar = async <T>(escrita: () => Promise<T>): Promise<T> =>
  gravandoSemCorrida({ logger, tituloId: 't1' }, escrita);

beforeEach(() => {
  logs.length = 0;
});

const falhando =
  (erro: Error): (() => Promise<never>) =>
  async () => {
    await Promise.resolve();
    throw erro;
  };

describe('gravandoSemCorrida (D54: a gravação da edição)', () => {
  it.each<[string, string, string | undefined]>([
    ['23P01 (número de parcela ativa repetido)', '23P01', undefined],
    ...[...RECUSAS_POR_CORRIDA].map(
      (texto) => [`42501 (${texto})`, '42501', texto] satisfies [string, string, string],
    ),
  ])('%s → 409 estado_alterado sem detalhes e um aviso no log', async (_nome, codigo, mensagem) => {
    const erro = await gravar(falhando(doAdapter(codigo, mensagem))).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroConflito);
    expect(erro).toMatchObject({ status: 409, codigo: 'estado_alterado', detalhes: {} });
    expect(avisosDe(logs)).toEqual([['t1', mensagem ?? codigo]]);
  });

  it.each([
    ['RLS', 'new row violates row-level security policy for table "parcelas"'],
    ['GRANT', 'permission denied for table parcelas'],
    ['gatilho que não é corrida', 'parcelas: parcela nasce aberta e sem baixa'],
    ['edição sensível sem reiniciar (defeito nosso)', 'titulos: edição sensível exige reiniciar a aprovação'],
    ['sem mensagem', undefined],
  ])('42501 de %s passa como veio (erro interno, não 409)', async (_nome, mensagem) => {
    const original = doAdapter('42501', mensagem);
    await expect(gravar(falhando(original))).rejects.toBe(original);
    expect(logs).toEqual([]);
  });

  it('outro erro passa como veio', async () => {
    const original = doAdapter('23505');
    await expect(gravar(falhando(original))).rejects.toBe(original);
    expect(logs).toEqual([]);
  });

  it('sem erro, devolve o resultado', async () => {
    await expect(gravar(async () => Promise.resolve(7))).resolves.toBe(7);
    expect(logs).toEqual([]);
  });
});
