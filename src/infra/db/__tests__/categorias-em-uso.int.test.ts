// S4.F1 · migration categorias_em_uso (P-36, D56): categoria com rateio de título não cancelado da
// mesma empresa não muda analitica nem natureza (gatilho categorias_em_uso, 23514). Nome, código e
// linha da DRE seguem livres; rateio só de título cancelado não prende a categoria.
import type { QueryResult } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { comoApp, dono, encerrarPools, inserirLinha } from './cenario-de-cadastros.js';
import {
  cancelarTitulo,
  criarEmpresaDeTitulos,
  type EmpresaDeTitulos,
  inserirParcela,
  inserirRateio,
  inserirTituloDa,
} from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarPools();
});

const EM_USO = { code: '23514', constraint: 'categorias_em_uso' };

/** Título aberto (R$ 100,00) com uma parcela e um rateio na categoria do cenário. */
async function tituloComRateio(empresa: EmpresaDeTitulos): Promise<string> {
  const tituloId = await inserirTituloDa(empresa);
  await inserirParcela({ organizacaoId: empresa.organizacaoId, tituloId });
  await inserirRateio({ organizacaoId: empresa.organizacaoId, tituloId, categoriaId: empresa.categoriaId });
  return tituloId;
}

async function alterarCategoria(
  empresa: EmpresaDeTitulos,
  sets: string,
  valores: unknown[] = [],
): Promise<QueryResult> {
  return comoApp({ organizacaoId: empresa.organizacaoId }, async (c) =>
    c.query(`update categorias set ${sets}, versao = versao + 1 where id = $1`, [
      empresa.categoriaId,
      ...valores,
    ]),
  );
}

describe('categorias: em uso por rateio de título não cancelado (gatilho categorias_em_uso, D56)', () => {
  it('P-36: mudar analitica com rateio de título aberto é recusado (23514), também para o dono', async () => {
    const empresa = await criarEmpresaDeTitulos();
    await tituloComRateio(empresa);
    await expect(alterarCategoria(empresa, 'analitica = false, linha_dre_id = null')).rejects.toMatchObject(
      EM_USO,
    );
    await expect(
      dono.query(`update categorias set analitica = false, linha_dre_id = null where id = $1`, [
        empresa.categoriaId,
      ]),
    ).rejects.toMatchObject(EM_USO);
  });

  it('P-36: mudar natureza com rateio de título aberto é recusado (23514)', async () => {
    const empresa = await criarEmpresaDeTitulos();
    await tituloComRateio(empresa);
    await expect(alterarCategoria(empresa, `natureza = 'custo'`)).rejects.toMatchObject(EM_USO);
  });

  it('com rateio só de título cancelado, analitica e natureza mudam', async () => {
    const empresa = await criarEmpresaDeTitulos();
    await cancelarTitulo(await tituloComRateio(empresa));
    const natureza = await alterarCategoria(empresa, `natureza = 'custo'`);
    expect(natureza.rowCount).toBe(1);
    const analitica = await alterarCategoria(empresa, 'analitica = false, linha_dre_id = null');
    expect(analitica.rowCount).toBe(1);
  });

  it('com rateio de título aberto, nome, código e linha da DRE mudam', async () => {
    const empresa = await criarEmpresaDeTitulos();
    await tituloComRateio(empresa);
    const outraLinha = await inserirLinha({ organizacaoId: empresa.organizacaoId });
    const alterada = await alterarCategoria(
      empresa,
      `nome = 'Aluguel da sede', codigo = $2, linha_dre_id = $3, analitica = true, natureza = 'despesa'`,
      [`C-${empresa.categoriaId}`, outraLinha],
    );
    expect(alterada.rowCount).toBe(1);
  });

  it('sem rateio, analitica e natureza mudam', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const natureza = await alterarCategoria(empresa, `natureza = 'custo'`);
    expect(natureza.rowCount).toBe(1);
    const analitica = await alterarCategoria(empresa, 'analitica = false, linha_dre_id = null');
    expect(analitica.rowCount).toBe(1);
  });

  it('rateio de título aberto de outra empresa não prende a categoria', async () => {
    const empresa = await criarEmpresaDeTitulos();
    const outra = await criarEmpresaDeTitulos();
    await tituloComRateio(outra);
    const alterada = await alterarCategoria(empresa, `natureza = 'custo'`);
    expect(alterada.rowCount).toBe(1);
  });
});
