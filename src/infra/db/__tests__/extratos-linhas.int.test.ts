// S7.2a · migration 09 extratos: da prévia ao extrato. A linha entra só na transação que confirma, igual à da
// prévia e a partir do corte da conta; repetidas (FITID e impressão digital) e possível duplicada (RN-17).
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from './cenario-de-cadastros.js';
import {
  abrir,
  type Colunas,
  type ComoLevar,
  confirmada,
  confirmando,
  criarEmpresaDeExtratos,
  type EmpresaDeExtratos,
  extratoDe,
  hashDe,
  importar,
  inserirPrevia,
  JUSTIFICATIVA,
  levar,
  mudar,
  naSessao,
  prepararImportacao,
} from './cenario-de-extratos.js';
import { recusaCom } from './cenario-do-livro.js';

afterAll(async () => {
  await encerrarPools();
});

const FORA_DA_CONFIRMACAO = recusaCom('42501', 'só na transação que confirma');
const DIFERENTE = recusaCom('23514', 'não é a que a prévia mostrou');
const IGNORADA = { situacao: 'ignorada', motivo: 'valor_zero', impressao_digital: null, ocorrencia: null };

/** Prepara as linhas e, em outra transação, confirma e leva do jeito pedido. */
async function confirmarLevando(
  e: EmpresaDeExtratos,
  linhas: readonly Colunas[],
  como: ComoLevar,
): Promise<string> {
  const id = await prepararImportacao(e, linhas);
  await naSessao(e, async (x) => {
    await mudar(id, confirmada(e), x);
    await levar(id, x, como);
  });
  return id;
}

describe('prévia', () => {
  it('só a importação em processamento recebe linhas', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await prepararImportacao(e);
    const gravando = naSessao(e, async (x) => inserirPrevia({ ...e, id }, [{ posicao: 2 }], x));
    await expect(gravando).rejects.toMatchObject(recusaCom('42501', 'só a importação em processamento'));
  });

  it.each<[string, Colunas, string]>([
    ['nova sem data', { data: null }, 'importacao_linhas_conteudo_ck'],
    ['nova de valor zero', { valor: 0 }, 'importacao_linhas_conteudo_ck'],
    ['nova com motivo', { motivo: 'valor_zero' }, 'importacao_linhas_motivo_ck'],
    ['ignorada sem motivo', { ...IGNORADA, motivo: null }, 'importacao_linhas_motivo_ck'],
    ['ignorada com FITID', { ...IGNORADA, fitid: 'F1' }, 'importacao_linhas_conteudo_ck'],
    ['impressão que não é SHA-256', { impressao_digital: 'abc' }, 'importacao_linhas_impressao_ck'],
    ['descrição com 501 caracteres', { descricao: 'x'.repeat(501) }, 'importacao_linhas_descricao_ck'],
  ])('linha recusada: %s', async (_caso, linha, constraint) => {
    const e = await criarEmpresaDeExtratos();
    await expect(prepararImportacao(e, [linha])).rejects.toMatchObject({ code: '23514', constraint });
  });
});

describe('extrato: só na transação que confirma', () => {
  it('leva as linhas da prévia com valor, FITID e posição, e deixa as ignoradas', async () => {
    const e = await criarEmpresaDeExtratos();
    const linhas = [{ fitid: 'F1', descricao: '' }, IGNORADA, { valor: '1500.01', documento: '123' }];
    expect(await extratoDe(await importar(e, linhas))).toEqual([
      { posicao: 1, valor: '-12.90', fitid: 'F1', anulada: false },
      { posicao: 3, valor: '1500.01', fitid: null, anulada: false },
    ]);
  });

  it('antes de confirmar e depois do COMMIT da confirmação, recusa', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await prepararImportacao(e, [{}, {}]);
    await expect(naSessao(e, async (x) => levar(id, x))).rejects.toMatchObject(FORA_DA_CONFIRMACAO);
    await naSessao(e, async (x) => {
      await mudar(id, confirmada(e), x);
      await levar(id, x, { onde: 'l.posicao = 1' });
    });
    const tardia = naSessao(e, async (x) => levar(id, x, { onde: 'l.posicao = 2' }));
    await expect(tardia).rejects.toMatchObject(FORA_DA_CONFIRMACAO);
    expect(await extratoDe(id)).toHaveLength(1);
  });

  it.each([
    ['valor', 'l.valor + 0.01'],
    ['data', 'l.data + 1'],
    ['descricao', `'OUTRA'`],
    ['documento', `'1'`],
    ['posicao', 'l.posicao + 1'],
    ['impressao_digital', `repeat('0', 64)`],
    ['ocorrencia', 'l.ocorrencia + 1'],
    ['fitid', `'INVENTADO'`],
  ])('%s diferente da prévia é recusado', async (coluna, expressao) => {
    const e = await criarEmpresaDeExtratos();
    const levando = confirmarLevando(e, [{ fitid: 'F1' }], { trocas: { [coluna]: expressao } });
    await expect(levando).rejects.toMatchObject(DIFERENTE);
  });

  it('já importada e ignorada não entram', async () => {
    const e = await criarEmpresaDeExtratos();
    const jaImportada = confirmarLevando(e, [{ situacao: 'ja_importada' }], { onde: 'true' });
    await expect(jaImportada).rejects.toMatchObject(DIFERENTE);
    const outra = await criarEmpresaDeExtratos();
    const trocas = { impressao_digital: `repeat('0', 64)`, ocorrencia: '1' };
    const ignorada = confirmarLevando(outra, [{ ...IGNORADA, valor: 1 }], { trocas, onde: 'true' });
    await expect(ignorada).rejects.toMatchObject(DIFERENTE);
  });

  it('RN-07c: linha antes do corte é recusada; a do dia do corte entra', async () => {
    const e = await criarEmpresaDeExtratos();
    const antes = importar(e, [{ data: '2025-12-31' }, {}], { conta_id: e.outraContaId });
    await expect(antes).rejects.toMatchObject(recusaCom('23514', 'anterior ao saldo inicial'));
    expect(await extratoDe(await importar(e, [{ data: '2026-01-01' }]))).toHaveLength(1);
  });
});

describe('linhas repetidas na conta', () => {
  const FITID = { code: '23505', constraint: 'extrato_linhas_fitid_uk' };

  it('FITID repetido é recusado, a não ser que vire nulo; em outra conta, entra', async () => {
    const e = await criarEmpresaDeExtratos();
    await importar(e, [{ fitid: 'F1' }]);
    const id = await prepararImportacao(e, [{ fitid: 'F1' }]);
    await expect(naSessao(e, confirmando(e, id))).rejects.toMatchObject(FITID);
    await naSessao(e, async (x) => {
      await mudar(id, confirmada(e), x);
      await levar(id, x, { trocas: { fitid: 'null' } });
    });
    expect(await extratoDe(id)).toMatchObject([{ fitid: null }]);
    const naOutra = await importar(e, [{ fitid: 'F1' }], { conta_id: e.outraContaId });
    expect(await extratoDe(naOutra)).toMatchObject([{ fitid: 'F1' }]);
  });

  it('impressão digital repetida só entra como outra ocorrência', async () => {
    const e = await criarEmpresaDeExtratos();
    const linha = { impressao_digital: hashDe('tarifa de dezembro') };
    await importar(e, [linha]);
    const id = await prepararImportacao(e, [linha]);
    const constraint = 'extrato_linhas_impressao_uk';
    await expect(naSessao(e, confirmando(e, id))).rejects.toMatchObject({ code: '23505', constraint });
    await naSessao(e, async (x) => mudar(id, { status: 'descartada' }, x));
    expect(await extratoDe(await importar(e, [{ ...linha, ocorrencia: 2 }]))).toHaveLength(1);
  });

  it('RN-17: possível duplicada só entra com justificativa; a prévia só com novas não a exige', async () => {
    const e = await criarEmpresaDeExtratos();
    const id = await prepararImportacao(e, [{}, { situacao: 'possivel_duplicada', motivo: 'repetida' }]);
    const semTexto = naSessao(e, confirmando(e, id));
    await expect(semTexto).rejects.toMatchObject(recusaCom('42501', 'só entra com justificativa'));
    await naSessao(e, confirmando(e, id, { justificativa_duplicadas: JUSTIFICATIVA }));
    expect(await extratoDe(id)).toHaveLength(2);
    expect(await extratoDe(await importar(e))).toHaveLength(1);
  });

  it('a importação que falha na confirmação continua pronta e sem linhas: tudo ou nada', async () => {
    const e = await criarEmpresaDeExtratos();
    await importar(e, [{ fitid: 'F1' }]);
    const id = await prepararImportacao(e, [{}, { fitid: 'F1' }]);
    await expect(naSessao(e, confirmando(e, id))).rejects.toMatchObject(FITID);
    expect(await extratoDe(id)).toEqual([]);
    await expect(naSessao(e, async (x) => abrir(e, x))).rejects.toMatchObject({ code: '23505' });
  });
});
