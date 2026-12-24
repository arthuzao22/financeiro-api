// S6.3 · travas das contas em ordem e o 22003 do gatilho `movimentacoes_lancar`, no Postgres real.
import { afterAll, describe, expect, it } from 'vitest';
import {
  dono,
  encerrarPools,
  esperarQuemEspera,
  inserirConta,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  criarEmpresaDoLivro,
  saldoDe,
  type EmpresaDoLivro,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { ehValorForaDoLimite } from '../../../infra/sqlstate/valor-fora-do-limite.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { ContasRepository } from '../../contas-financeiras/repositories/contas.repository.js';
import { recusandoSaldoForaDoLimite } from '../repositories/saldo-fora-do-limite.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const contas = new ContasRepository();

/** Trava como a aplicação e devolve os ids, na ordem em que vieram. */
async function travar(empresa: EmpresaDoLivro, ids: readonly string[]): Promise<string[]> {
  const { organizacaoId } = empresa;
  return banco.comTenant(empresa, async (tx) => {
    const travadas = await contas.travarVarias(tx, { organizacaoId, ids });
    return travadas.map(({ id }) => id);
  });
}

/**
 * Oito contas na ordem em que foram gravadas. Os ids são sorteados, então a ordem física não é a do id: sem o
 * `ORDER BY`, a varredura as devolveria fora de ordem.
 */
async function oitoContas({ organizacaoId }: EmpresaDoLivro): Promise<string[]> {
  const ids: string[] = [];
  while (ids.length < 8) ids.push(await inserirConta({ organizacaoId }));
  return ids;
}

describe('ContasRepository.travarVarias', () => {
  it('devolve cada conta uma vez, por id; a de outra empresa e a inexistente não vêm', async () => {
    const [empresa, outra] = [await criarEmpresaDoLivro(), await criarEmpresaDoLivro()];
    const gravadas = await oitoContas(empresa);
    const ids = [...gravadas, outra.contaId, ...gravadas, novoUuidV7()];
    expect(await travar(empresa, ids)).toEqual([...gravadas].sort());
    expect(await travar(empresa, [])).toEqual([]);
  });

  it('transações cruzadas: param na menor sem segurar a maior, e as duas terminam sem impasse', async () => {
    const empresa = await criarEmpresaDoLivro();
    const [menor = '', maior = ''] = [empresa.contaId, empresa.outraContaId].sort();
    const [pausa, sonda] = [await dono.connect(), await dono.connect()];
    try {
      await pausa.query('begin');
      const { rows } = await pausa.query<{ pid: number }>(
        `select pg_backend_pid() as pid from contas_financeiras where id = $1 for update`,
        [menor],
      );
      const cruzadas = Promise.all([travar(empresa, [maior, menor]), travar(empresa, [menor, maior])]);
      await esperarQuemEspera(rows[0]?.pid ?? 0);
      const livre = await sonda.query('select id from contas_financeiras where id = $1 for update nowait', [
        maior,
      ]);
      expect(livre.rowCount).toBe(1);
      await pausa.query('commit');
      expect(await cruzadas).toEqual([
        [menor, maior],
        [menor, maior],
      ]);
    } finally {
      pausa.release(true);
      sonda.release(true);
    }
  });
});

describe('saldo que não cabe em numeric(15,2)', () => {
  /** Um centavo além do limite, gravado pelo Prisma; o gatilho recusa já no INSERT. */
  async function estourar(empresa: EmpresaDoLivro, contaId: string): Promise<number> {
    const id = novoUuidV7();
    return banco.comTenant(
      empresa,
      async (tx) => tx.$executeRaw`
        INSERT INTO movimentacoes (id, organizacao_id, conta_id, data_efetiva, valor, sentido, tipo, descricao,
                                   origem, chave_idempotencia, criado_por)
        VALUES (${id}::uuid, ${empresa.organizacaoId}::uuid, ${contaId}::uuid, '2026-12-10', 0.01, 'entrada',
                'ajuste_saldo', 'Ajuste', 'manual', ${id}, ${empresa.usuarioId}::uuid)`,
    );
  }

  it('o adapter entrega o 22003 do gatilho, que vira 422 saldo_fora_do_limite, e nada muda', async () => {
    const empresa = await criarEmpresaDoLivro();
    const { organizacaoId } = empresa;
    const contaId = await inserirConta({ organizacaoId, saldoInicial: '9999999999999.99' });

    const cru: unknown = await estourar(empresa, contaId).catch((erro: unknown) => erro);
    expect(ehValorForaDoLimite(cru)).toBe(true);

    const traduzido = recusandoSaldoForaDoLimite(async () => estourar(empresa, contaId));
    await expect(traduzido).rejects.toMatchObject({ status: 422, codigo: 'saldo_fora_do_limite' });
    expect(await saldoDe(contaId)).toBe('9999999999999.99');
  });
});
