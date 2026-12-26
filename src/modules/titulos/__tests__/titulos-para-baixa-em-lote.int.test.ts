// S6.6a · vários títulos e as parcelas deles travados e lidos de uma vez: por id, só os da empresa.
import { afterAll, describe, expect, it } from 'vitest';
import { montarTituloSobBaixa } from '../../../composicao/titulos.js';
import {
  dono,
  encerrarPools,
  esperarQuemEspera,
  inserirAnalitica,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  cancelarTitulo,
  completoDa,
  criarEmpresaDeTitulos,
  levarTituloA,
  type EmpresaDeTitulos,
  type TituloCompleto,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const titulos = montarTituloSobBaixa();

interface Lote {
  readonly empresa: EmpresaDeTitulos;
  /** Por id. */
  readonly a: TituloCompleto;
  readonly b: TituloCompleto;
}

const DUAS = { parcelas: [{ valor: '40.00' }, { valor: '60.00' }] };

/** Dois títulos de duas parcelas na mesma empresa. */
async function doisTitulos(): Promise<Lote> {
  const empresa = await criarEmpresaDeTitulos();
  const [um, dois] = [await completoDa(empresa, DUAS), await completoDa(empresa, DUAS)];
  return um.id < dois.id ? { empresa, a: um, b: dois } : { empresa, a: dois, b: um };
}

/** `tabela` diz qual linha outra sessão segura; devolve os títulos depois de solta. */
async function travandoComPausa(
  { empresa, a, b }: Lote,
  presa: { readonly tabela: 'titulos' | 'parcelas'; readonly id: string },
  enquantoEspera: () => Promise<void>,
): Promise<string[]> {
  const { organizacaoId } = empresa;
  const pausa = await dono.connect();
  try {
    await pausa.query('begin');
    const { rows } = await pausa.query<{ pid: number }>(
      `select pg_backend_pid() as pid from ${presa.tabela} where id = $1 for update`,
      [presa.id],
    );
    const travando = banco.comTenant(empresa, async (tx) => {
      const travados = await titulos.travarVarios(tx, { organizacaoId, ids: [b.id, a.id] });
      const ids = travados.map(({ id }) => id);
      await titulos.travarParcelas(tx, { organizacaoId, ids: [...ids].reverse() });
      return ids;
    });
    await esperarQuemEspera(rows[0]?.pid ?? 0);
    await enquantoEspera();
    await pausa.query('commit');
    return await travando;
  } finally {
    pausa.release(true);
  }
}

const PRESA = { code: '55P03' };

describe('TituloSobBaixaService: vários títulos', () => {
  it('traz cada título com as parcelas dele, por id, e deixa fora o de outra empresa', async () => {
    const { empresa, a, b } = await doisTitulos();
    const alheio = await completoDa(await criarEmpresaDeTitulos());
    const { organizacaoId } = empresa;
    const ids = [b.id, alheio.id, a.id];
    const { travados, parcelas } = await banco.comTenant(empresa, async (tx) => ({
      travados: await titulos.travarVarios(tx, { organizacaoId, ids }),
      parcelas: await titulos.travarParcelas(tx, { organizacaoId, ids }),
    }));
    const comum = { pessoaId: empresa.pessoaId, status: 'aberto', versao: 1 };
    expect(travados).toMatchObject([
      { id: a.id, ...comum },
      { id: b.id, ...comum },
    ]);
    const idsDe = (id: string): string[] | undefined => parcelas.get(id)?.map((parcela) => parcela.id);
    expect(idsDe(a.id)).toEqual([...a.parcelas].sort());
    expect(idsDe(b.id)).toEqual([...b.parcelas].sort());
    expect(idsDe(alheio.id)).toEqual([]);
  });

  it('S6.6c: a releitura traz só os da empresa, também sem o RLS para esconder o alheio', async () => {
    const { empresa, a, b } = await doisTitulos();
    const alheio = await completoDa(await criarEmpresaDeTitulos());
    const chaves = { organizacaoId: empresa.organizacaoId, ids: [b.id, alheio.id, a.id] };
    const lidos = await banco.comSistema(async (tx) => titulos.lerVarios(tx, chaves));
    expect(lidos.map(({ id }) => id)).toEqual([a.id, b.id]);
  });

  it('pedidos de trás para a frente, os títulos são travados do menor para o maior', async () => {
    const lote = await doisTitulos();
    const travados = await travandoComPausa(lote, { tabela: 'titulos', id: lote.a.id }, async () => {
      const maior = await dono.query('select 1 from titulos where id = $1 for update nowait', [lote.b.id]);
      expect(maior.rowCount).toBe(1);
    });
    expect(travados).toEqual([lote.a.id, lote.b.id]);
  });

  it('as parcelas vêm depois de todos os títulos, por id entre os títulos', async () => {
    const lote = await doisTitulos();
    const [menor = '', ...maiores] = [...lote.a.parcelas, ...lote.b.parcelas].sort();
    await travandoComPausa(lote, { tabela: 'parcelas', id: menor }, async () => {
      for (const { id } of [lote.a, lote.b]) {
        const titulo = dono.query('select 1 from titulos where id = $1 for no key update nowait', [id]);
        await expect(titulo).rejects.toMatchObject(PRESA);
      }
      const livres = await dono.query('select 1 from parcelas where id = any($1) for update nowait', [
        maiores,
      ]);
      expect(livres.rowCount).toBe(3);
    });
  });

  it('S6.6b: o título de cada parcela, cancelada inclusive; a de outra empresa não vem', async () => {
    const { empresa, a, b } = await doisTitulos();
    const alheio = await completoDa(await criarEmpresaDeTitulos());
    await cancelarTitulo(b.id);
    const ids = [...b.parcelas, ...alheio.parcelas, ...a.parcelas];
    const donos = await banco.comTenant(empresa, async (tx) =>
      titulos.titulosDasParcelas(tx, { organizacaoId: empresa.organizacaoId, ids }),
    );
    const esperados = [...a.parcelas.map((id) => [id, a.id]), ...b.parcelas.map((id) => [id, b.id])];
    expect(Object.fromEntries(donos)).toEqual(Object.fromEntries(esperados));
  });

  it('o rateio de cada título, numa leitura; id que não é o do banco é erro, não vazio', async () => {
    const { empresa, a } = await doisTitulos();
    const { organizacaoId, categoriaId } = empresa;
    const outra = await inserirAnalitica({ organizacaoId });
    const c = await completoDa(empresa, {
      rateio: [{ valor: '30.00' }, { valor: '70.00', categoriaId: outra }],
    });
    const rateios = await banco.comTenant(empresa, async (tx) =>
      titulos.rateiosDe(tx, { organizacaoId, ids: [c.id, a.id] }),
    );
    expect(rateios.get(a.id)).toEqual([{ categoriaId, centroDeCustoId: null }]);
    expect(rateios.get(c.id)).toHaveLength(2);
    expect(rateios.get(c.id)).toContainEqual({ categoriaId: outra, centroDeCustoId: null });
    const emMaiusculas = banco.comTenant(empresa, async (tx) =>
      titulos.rateioDo(tx, { organizacaoId, id: a.id.toUpperCase() }),
    );
    await expect(emMaiusculas).rejects.toThrow('não foi pedido');
  });

  it('D79: só avisam os aprovados a pagar cujo cadastro mudou', async () => {
    const { empresa, a, b } = await doisTitulos();
    const { organizacaoId } = empresa;
    const receber = await completoDa(empresa, { tipo: 'receber' });
    await levarTituloA(a.id, 'aberto', '2026-12-20T12:00:00Z');
    const avisos = async (): Promise<string[]> =>
      banco.comTenant(empresa, async (tx) => {
        const ids = [a.id, b.id, receber.id];
        const travados = await titulos.travarVarios(tx, { organizacaoId, ids });
        return [...(await titulos.cadastrosAlterados(tx, organizacaoId, travados))];
      });
    expect(await avisos()).toEqual([]);
    await dono.query(`update pessoas set nome = nome || ' Ltda' where id = $1`, [empresa.pessoaId]);
    expect(await avisos()).toEqual([a.id]);
  });
});
