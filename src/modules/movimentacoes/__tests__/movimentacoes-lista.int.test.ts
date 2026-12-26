// S6.9b · GET /movimentacoes pela rota (D85; cenários 8 a 10): o que cada linha traz, filtros, cursor, ações,
// quem pode e a separação entre empresas.
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  encerrarAssinatura,
  encerrarTudo,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { type Cena, lancarOk, novaCena, transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { baixarOk } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import { novoMembro } from '../../baixas/__tests__/apoio-do-pedido-de-excesso.js';
import { novoTitulo } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import {
  contasDoParecer,
  ler,
  linhaDe,
  linhasDe,
  livroDoParecer,
  paginaDe,
  recusaDa,
} from './apoio-das-consultas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const CAMINHO = '/movimentacoes';

async function nomeDe(tabela: 'pessoas' | 'categorias', id: string): Promise<string> {
  const { rows } = await dono.query<{ nome: string }>(`select nome from ${tabela} where id = $1`, [id]);
  return rows[0]?.nome ?? '';
}

describe('o que a linha traz', () => {
  it('o livro do parecer, da data mais nova para a mais antiga', async () => {
    const cena = await contasDoParecer(app);
    const ids = await livroDoParecer(cena);
    const linhas = await linhasDe(cena);
    expect(linhas.map(({ dataEfetiva }) => dataEfetiva)).toEqual([
      '2026-12-20',
      '2026-12-20',
      '2026-12-15',
      '2026-12-10',
      '2026-12-03',
      '2026-12-03',
    ]);
    const posicoes = linhas.map(({ dataEfetiva, id }) => `${dataEfetiva} ${id}`);
    expect(posicoes).toEqual([...posicoes].sort().reverse());

    const pessoa = { id: cena.pessoaId, nome: await nomeDe('pessoas', cena.pessoaId) };
    const original = await linhaDe(cena, ids.pagamento);
    const estorno = await linhaDe(cena, ids.estorno);
    expect(original).toMatchObject({
      conta: { id: cena.contaId, nome: 'Conta C' },
      tipo: 'pagamento',
      sentido: 'saida',
      valor: '1020.00',
      origem: 'manual',
      estornada: true,
      estornoId: ids.estorno,
      estornoDeId: null,
      parId: null,
      outraConta: null,
      pessoa,
      categoria: null,
    });
    expect(original.titulos).toHaveLength(1);
    expect(estorno).toMatchObject({
      tipo: 'estorno',
      sentido: 'entrada',
      valor: '1020.00',
      estornada: false,
      estornoId: null,
      estornoDeId: ids.pagamento,
      pessoa,
      titulos: original.titulos,
      categoria: null,
    });
  });

  it('transferência: cada linha mostra a outra conta, também no estorno', async () => {
    const cena = await contasDoParecer(app);
    const { saida, entrada } = await transferirOk(cena, { dataEfetiva: '2026-12-20' });
    await estornarOk(cena, entrada.id);
    const linhas = await linhasDe(cena);
    const c = { id: cena.contaId, nome: 'Conta C' };
    const d = { id: cena.outraContaId, nome: 'Conta D' };
    const vistas = linhas.map(({ conta, outraConta, sentido, estornoDeId }) => {
      return { conta, outraConta, sentido, estornoDeId };
    });
    expect(vistas).toHaveLength(4);
    expect(vistas).toEqual(
      expect.arrayContaining([
        { conta: c, outraConta: d, sentido: 'saida', estornoDeId: null },
        { conta: d, outraConta: c, sentido: 'entrada', estornoDeId: null },
        { conta: c, outraConta: d, sentido: 'entrada', estornoDeId: saida.id },
        { conta: d, outraConta: c, sentido: 'saida', estornoDeId: entrada.id },
      ]),
    );
    expect(new Set(linhas.map(({ parId }) => parId)).size).toBe(2);
    expect(linhas.every(({ pessoa, titulos }) => pessoa === null && titulos.length === 0)).toBe(true);
  });

  it('avulsa: a categoria, que o estorno herda', async () => {
    const cena = await novaCena(app);
    const { id } = await lancarOk(cena);
    const { estorno } = await estornarOk(cena, id);
    const categoria = { id: cena.categoriaId, nome: await nomeDe('categorias', cena.categoriaId) };
    for (const linha of [id, estorno.id]) {
      expect(await linhaDe(cena, linha)).toMatchObject({ categoria, pessoa: null, titulos: [] });
    }
  });

  it('8 (D82): a múltipla é uma linha, com os três títulos e a pessoa; o estorno, idem', async () => {
    const cena = await novaCena(app);
    const titulos = [await novoTitulo(cena), await novoTitulo(cena), await novoTitulo(cena)];
    const valores = [30_000n, 20_000n, 10_000n];
    const itens = titulos.map((titulo, i) => pagando(titulo, 0, [valores[i] ?? 0n]));
    const { baixa } = await baixarOk(cena, itens);
    const [linha, ...resto] = await linhasDe(cena);
    expect(resto).toEqual([]);
    expect(linha).toMatchObject({ id: baixa.id, valor: '600.00', pessoa: { id: cena.pessoaId } });
    const ids = titulos.map(({ tituloId }) => tituloId).sort();
    expect(linha?.titulos.map(({ id }) => id)).toEqual(ids);

    const { estorno } = await estornarOk(cena, baixa.id);
    const { titulos: herdados, pessoa } = await linhaDe(cena, estorno.id);
    expect({ titulos: herdados, pessoa }).toEqual({ titulos: linha?.titulos, pessoa: linha?.pessoa });
  });

  it('duas parcelas do mesmo título: o título vem uma vez', async () => {
    const cena = await novaCena(app);
    const parcela = { valor: '500.00', vencimento: '2026-12-09' };
    const titulo = await novoTitulo(cena, { parcelas: [parcela, parcela] });
    await baixarOk(cena, [pagando(titulo, 0, [50_000n]), pagando(titulo, 1, [50_000n])]);
    const [linha] = await linhasDe(cena);
    expect(linha?.titulos.map(({ id }) => id)).toEqual([titulo.tituloId]);
  });
});

describe('filtros e páginas', () => {
  let guardada: SessaoWeb | null = null;
  /** Uma só para as recusas de formato. */
  const sessao = async (): Promise<SessaoWeb> => (guardada ??= (await novaCena(app)).sessao);

  it('conta, período, tipo, sentido e busca, combinados com E', async () => {
    const cena = await contasDoParecer(app);
    const ids = await livroDoParecer(cena);
    await lancarOk(cena, { descricao: 'Taxa de 5% do_mês', dataEfetiva: '2026-12-21' });
    const achadas = async (consulta: object): Promise<string[]> =>
      (await linhasDe(cena, consulta)).map(({ id }) => id).sort();

    expect(await achadas({ contaId: cena.outraContaId })).toEqual([ids.entrada]);
    const doDia3 = { contaId: cena.contaId, inicio: '2026-12-03', fim: '2026-12-03' };
    expect(await achadas(doDia3)).toEqual([ids.recebimento, ids.tarifa].sort());
    expect(await achadas({ fim: '2026-12-10', sentido: 'saida' })).toEqual(
      [ids.tarifa, ids.pagamento].sort(),
    );
    expect(await achadas({ tipo: 'estorno' })).toEqual([ids.estorno]);
    expect(await achadas({ tipo: 'tarifa', busca: 'cESTA' })).toEqual([ids.tarifa]);
    for (const busca of ['5%', 'do_m']) expect(await achadas({ busca })).toHaveLength(1);
    for (const busca of ['%', '_', '\\']) {
      expect(await achadas({ busca }), busca).toHaveLength(busca === '\\' ? 0 : 1);
    }
  });

  it('9: 5 linhas em páginas de 2, com lançamentos em data passada no meio', async () => {
    const cena = await novaCena(app);
    const originais: string[] = [];
    for (const dia of ['05', '05', '05', '08', '09']) {
      originais.push((await lancarOk(cena, { dataEfetiva: `2026-12-${dia}` })).id);
    }
    const lidas: string[] = [];
    const ler2 = async (cursor: string | null): Promise<string | null> => {
      const { dados, meta } = await paginaDe(cena, { limite: 2, ...(cursor !== null && { cursor }) });
      lidas.push(...dados.map(({ id }) => id));
      return meta.proximoCursor;
    };
    let cursor = await ler2(null);
    const emDataLida = await lancarOk(cena, { dataEfetiva: '2026-12-09' });
    const emDataPorLer = await lancarOk(cena, { dataEfetiva: '2026-12-02' });
    while (cursor !== null) cursor = await ler2(cursor);

    expect(new Set(lidas).size).toBe(lidas.length);
    expect([...lidas].sort()).toEqual([...originais, emDataPorLer.id].sort());
    expect((await linhasDe(cena)).map(({ id }) => id)).toContain(emDataLida.id);
  });

  it.each([
    [{ cursor: 'nao-e-um-cursor' }, '400 cursor_invalido'],
    [{ cursor: Buffer.from('{"data":"2026-02-30","id":"x"}').toString('base64url') }, '400 cursor_invalido'],
    [{ inicio: '2026-02-30', fim: '2026-12-01' }, '400 validacao'],
    [{ inicio: '2026-12-02', fim: '2026-12-01' }, '400 validacao'],
    [{ busca: 'a\u0000b' }, '400 validacao'],
    [{ pessoaId: 'x' }, '400 validacao'],
  ])('%j → %s', async (consulta, recusa) => {
    expect(recusaDa(await ler({ app, sessao: await sessao() }, { caminho: CAMINHO, consulta }))).toBe(recusa);
  });
});

describe('ações e acesso', () => {
  const acoesDe = async (cena: Cena, id: string): Promise<readonly string[]> =>
    (await linhaDe(cena, id)).acoesPermitidas;

  it('10 (D85 m): estornar na que vale, para quem pode', async () => {
    const cena = await contasDoParecer(app);
    const ids = await livroDoParecer(cena);
    for (const id of [ids.recebimento, ids.tarifa, ids.saida, ids.entrada]) {
      expect(await acoesDe(cena, id)).toEqual(['estornar']);
    }
    for (const id of [ids.pagamento, ids.estorno]) expect(await acoesDe(cena, id)).toEqual([]);

    const { sessao } = await novoMembro(cena, { negadas: ['bancario.movimentar'] });
    expect((await linhaDe(cena, ids.recebimento, sessao)).acoesPermitidas).toEqual(['estornar']);
    expect((await linhaDe(cena, ids.tarifa, sessao)).acoesPermitidas).toEqual([]);

    const leitura = await novoMembro(cena, { papel: 'leitura' });
    const vistas = await linhasDe(cena, {}, leitura.sessao);
    expect(vistas.flatMap(({ acoesPermitidas }) => acoesPermitidas)).toEqual([]);
  });

  it('403 sem titulos.ver, sem cadastros.ver ou sem o módulo bancario', async () => {
    const cena = await novaCena(app);
    for (const permissao of ['titulos.ver', 'cadastros.ver'] as const) {
      const { sessao } = await novoMembro(cena, { negadas: [permissao] });
      expect(recusaDa(await ler(cena, { caminho: CAMINHO, sessao }))).toBe('403 sem_permissao');
    }
    await encerrarAssinatura(cena.assinaturaId);
    expect(recusaDa(await ler(cena, { caminho: CAMINHO }))).toBe('403 modulo_inativo');
  });

  it('cada empresa vê só o próprio livro; a conta de outra dá lista vazia', async () => {
    const [a, b] = [await novaCena(app), await novaCena(app)];
    const daA = await lancarOk(a);
    const daB = await lancarOk(b);
    expect((await linhasDe(a)).map(({ id }) => id)).toEqual([daA.id]);
    expect((await linhasDe(b)).map(({ id }) => id)).toEqual([daB.id]);
    expect(await linhasDe(a, { contaId: b.contaId })).toEqual([]);
    const cursor = Buffer.from(JSON.stringify({ data: '2026-12-31', id: daB.id })).toString('base64url');
    expect((await linhasDe(a, { cursor })).map(({ id }) => id)).toEqual([daA.id]);
  });
});
