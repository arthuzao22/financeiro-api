import { afterEach, describe, expect, it, vi } from 'vitest';
import { BancoSemConexao } from '../../db/__tests__/banco-sem-conexao.js';
import { IdempotenciaRepository } from '../idempotencia.repository.js';

const PEDIDO = {
  usuarioId: '0193a1b2-0000-7000-8000-000000000011',
  chave: 'chave-de-teste',
  metodoRota: 'POST /api/v1/titulos org=0193a1b2-0000-7000-8000-000000000001',
  hashCorpo: 'h',
};

afterEach(() => {
  vi.restoreAllMocks();
});

// O intervalo entre o INSERT recusado e a leitura não se reproduz no Postgres sem trava manual:
// aqui o banco é simulado (a corrida real, com duas reservas simultâneas, está no .int.test).
describe('IdempotenciaRepository (unidade, banco simulado)', () => {
  it('corrida: INSERT recusado e a linha sumiu antes da leitura (a outra liberou com 5xx) → em_andamento', async () => {
    const banco = new BancoSemConexao();
    const delegado = banco.tx.idempotencia;
    vi.spyOn(delegado, 'deleteMany').mockResolvedValue({ count: 0 });
    vi.spyOn(delegado, 'createMany').mockResolvedValue({ count: 0 });
    const ler = vi.spyOn(delegado, 'findUnique').mockResolvedValue(null);

    await expect(new IdempotenciaRepository(banco).reservar(PEDIDO)).resolves.toEqual({
      tipo: 'em_andamento',
    });
    expect(ler).toHaveBeenCalledOnce();
    expect(banco.contextos).toEqual([{ organizacaoId: null, usuarioId: PEDIDO.usuarioId, sistema: false }]);
  });
});
