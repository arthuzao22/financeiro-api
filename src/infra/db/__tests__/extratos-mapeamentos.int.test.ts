// S7.2a · migration 09 extratos: mapeamentos_csv, da conta ou de todas, com nome único entre os ativos.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from './cenario-de-cadastros.js';
import { criarEmpresaDeExtratos, type EmpresaDeExtratos, naSessao } from './cenario-de-extratos.js';

afterAll(async () => {
  await encerrarPools();
});

interface NovoMapeamento {
  readonly nome: string;
  readonly contaId?: string;
  readonly config?: string;
}

async function criar(e: EmpresaDeExtratos, dados: NovoMapeamento): Promise<string> {
  const id = randomUUID();
  const { nome, contaId = null, config = '{}' } = dados;
  await naSessao(e, async (x) =>
    x.query(
      `insert into mapeamentos_csv (id, organizacao_id, conta_id, nome, config, updated_at)
       values ($1, $2, $3, $4, $5, now())`,
      [id, e.organizacaoId, contaId, nome, config],
    ),
  );
  return id;
}

const REPETIDO = { code: '23505', constraint: 'mapeamentos_csv_nome_uk' };

describe('mapeamento de CSV', () => {
  it('o mesmo nome vale no geral e em cada conta, e não se repete em nenhum', async () => {
    const e = await criarEmpresaDeExtratos();
    const lugares = [{}, { contaId: e.contaId }, { contaId: e.outraContaId }];
    for (const lugar of lugares) await criar(e, { nome: 'Banco Azul', ...lugar });
    for (const lugar of lugares) {
      await expect(criar(e, { nome: 'BANCO azul', ...lugar })).rejects.toMatchObject(REPETIDO);
    }
    const outra = await criarEmpresaDeExtratos();
    await expect(criar(outra, { nome: 'Banco Azul' })).resolves.not.toBe('');
  });

  it('inativar libera o nome; reativar com o nome já usado é recusado', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await criar(e, { nome: 'Banco Azul' });
    const ativar = async (ativo: boolean): Promise<unknown> =>
      naSessao(e, async (x) =>
        x.query(`update mapeamentos_csv set ativo = $2, versao = versao + 1 where id = $1`, [id, ativo]),
      );
    await ativar(false);
    await criar(e, { nome: 'Banco Azul' });
    await expect(ativar(true)).rejects.toMatchObject(REPETIDO);
  });

  it('conta de outra empresa, nome em branco e config que não é objeto são recusados', async () => {
    const e = await criarEmpresaDeExtratos();
    const { contaId } = await criarEmpresaDeExtratos();
    const casos: [NovoMapeamento, string][] = [
      [{ nome: 'X', contaId }, 'mapeamentos_csv_conta_fk'],
      [{ nome: ' \n' }, 'mapeamentos_csv_nome_ck'],
      [{ nome: 'X', config: '[]' }, 'mapeamentos_csv_config_ck'],
      [{ nome: 'X', config: JSON.stringify({ a: 'x'.repeat(17_000) }) }, 'mapeamentos_csv_config_ck'],
    ];
    for (const [dados, constraint] of casos) {
      await expect(criar(e, dados)).rejects.toMatchObject({ constraint });
    }
  });
});
