// S6.4a · categorias dos encargos por função: isolamento entre empresas e a trava FOR SHARE.
import { afterAll, describe, expect, it } from 'vitest';
import { naturezaExigidaPela } from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import {
  dono,
  encerrarPools,
  esperarQuemEspera,
  inserirAnalitica,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { criarEmpresaDeTitulos } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { CategoriasPorFuncaoRepository } from '../repositories/categorias-por-funcao.repository.js';
import { CategoriasPorFuncaoService } from '../services/categorias-por-funcao.service.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const categorias = new CategoriasPorFuncaoRepository();
const FUNCOES = ['juros_pagos', 'multa_paga'] as const;
type Funcao = (typeof FUNCOES)[number];

const idsDe = (lidas: readonly { readonly id: string }[]): string[] => lidas.map(({ id }) => id);

async function comFuncao(organizacaoId: string, funcao: Funcao): Promise<string> {
  const id = await inserirAnalitica({ organizacaoId, natureza: naturezaExigidaPela(funcao) });
  await dono.query('update categorias set funcao = $2 where id = $1', [id, funcao]);
  return id;
}

describe('CategoriasPorFuncaoRepository.travar', () => {
  it('só as pedidas, da empresa da sessão, por id', async () => {
    const [minha, outra] = [await criarEmpresaDeTitulos(), await criarEmpresaDeTitulos()];
    const ids = [
      await comFuncao(minha.organizacaoId, FUNCOES[0]),
      await comFuncao(minha.organizacaoId, FUNCOES[1]),
    ];
    await comFuncao(outra.organizacaoId, FUNCOES[0]);
    const ler = async (organizacaoId: string, funcoes: readonly Funcao[]): Promise<string[]> =>
      idsDe(await banco.comTenant(minha, async (tx) => categorias.travar(tx, { organizacaoId, funcoes })));
    expect(await ler(minha.organizacaoId, FUNCOES)).toEqual([...ids].sort());
    expect(await ler(minha.organizacaoId, ['juros_pagos'])).toEqual([ids[0]]);
    expect(await ler(outra.organizacaoId, FUNCOES)).toEqual([]);
  });

  it('outra baixa lê junto; quem muda a categoria espera', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const id = await comFuncao(empresa.organizacaoId, 'juros_pagos');
    await banco.comTenant(empresa, async (tx) => {
      await categorias.travar(tx, { organizacaoId: empresa.organizacaoId, funcoes: ['juros_pagos'] });
      const junto = await dono.query('select 1 from categorias where id = $1 for share nowait', [id]);
      expect(junto.rowCount).toBe(1);
      const mudar = dono.query('select 1 from categorias where id = $1 for no key update nowait', [id]);
      await expect(mudar).rejects.toMatchObject({ code: '55P03' });
    });
  });
});

describe('CategoriasPorFuncaoService.travar', () => {
  it('a função muda de X para Y enquanto espera a trava de X: usa Y', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const { organizacaoId } = empresa;
    const x = await comFuncao(organizacaoId, 'juros_pagos');
    const multa = await comFuncao(organizacaoId, 'multa_paga');
    const y = await inserirAnalitica({ organizacaoId, natureza: 'financeira' });
    const service = new CategoriasPorFuncaoService(categorias);
    const admin = await dono.connect();
    try {
      await admin.query('begin');
      const { rows } = await admin.query<{ pid: number }>('select pg_backend_pid() as pid');
      await admin.query('update categorias set funcao = null where id = $1', [x]);
      await admin.query(`update categorias set funcao = 'juros_pagos' where id = $1`, [y]);
      const busca = { organizacaoId, funcoes: FUNCOES };
      const travando = banco.comTenant(empresa, async (tx) => service.travar(tx, busca));
      await esperarQuemEspera(rows[0]?.pid ?? 0);
      await admin.query('commit');
      expect(Object.fromEntries(await travando)).toEqual({ juros_pagos: y, multa_paga: multa });
    } finally {
      admin.release(true);
    }
  });
});
