import { describe, expect, it } from 'vitest';
import { ErroConflito, ErroRegra } from '../../../shared/errors/index.js';
import { RECUSA_CATEGORIA_EM_USO, traduzindoConflitos } from '../services/conflitos-do-plano.js';

/** O 23514 do gatilho `categorias_em_uso` como o adapter-pg entrega (sem o `constraint`). */
const categoriaEmUso = Object.assign(new Error('falha do banco'), {
  meta: {
    driverAdapterError: {
      cause: {
        originalCode: '23514',
        originalMessage: RECUSA_CATEGORIA_EM_USO,
      },
    },
  },
});

const unicidade = Object.assign(new Error('falha do banco'), {
  meta: {
    driverAdapterError: {
      cause: { originalCode: '23505', constraint: { index: 'categorias_codigo_uk' } },
    },
  },
});

const falhando = (erro: Error) => async (): Promise<never> => Promise.reject(erro);

describe('traduzindoConflitos (plano de contas)', () => {
  it('D56: o 23514 de categorias_em_uso vira 422 categoria_em_uso', async () => {
    const recusa = traduzindoConflitos(falhando(categoriaEmUso));
    await expect(recusa).rejects.toBeInstanceOf(ErroRegra);
    await expect(traduzindoConflitos(falhando(categoriaEmUso))).rejects.toMatchObject({
      codigo: 'categoria_em_uso',
    });
  });

  it('outro 23514 do plano (ex.: categorias_sem_ciclo) passa como veio', async () => {
    const ciclo = Object.assign(new Error('falha do banco'), {
      meta: {
        driverAdapterError: {
          cause: { originalCode: '23514', originalMessage: 'categorias: a hierarquia não pode ter ciclo' },
        },
      },
    });
    await expect(traduzindoConflitos(falhando(ciclo))).rejects.toBe(ciclo);
  });

  it('o 23505 conhecido continua virando 409', async () => {
    await expect(traduzindoConflitos(falhando(unicidade))).rejects.toBeInstanceOf(ErroConflito);
  });

  it('outro erro passa como veio', async () => {
    const outro = new Error('outro');
    await expect(traduzindoConflitos(falhando(outro))).rejects.toBe(outro);
  });
});
