// S7.2b · migration 09b conciliacoes (RN-20): no COMMIT, a soma com sinal das linhas é a das movimentações, ao
// centavo, com ao menos uma de cada lado; e cada uma em no máximo uma conciliação ativa.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encerrarPools } from './cenario-de-cadastros.js';
import { naSessao } from './cenario-de-extratos.js';
import {
  conciliando,
  conciliar,
  criarEmpresaDeConciliacoes,
  type EmpresaDeConciliacoes,
  importarValores,
  inserirConciliacao,
  inserirItens,
  type Lados,
  linhaDe,
  movimentacaoDe,
  parConciliado,
  situacaoDe,
} from './cenario-de-conciliacoes.js';
import { recusaCom } from './cenario-do-livro.js';

const SOMA = recusaCom('23514', 'conciliacoes: a soma das linhas do extrato não é igual à das movimentações');
const FALTA = recusaCom('23514', 'ao menos uma linha do extrato e uma movimentação');

let e: EmpresaDeConciliacoes;
beforeAll(async () => {
  e = await criarEmpresaDeConciliacoes();
});
afterAll(async () => {
  await encerrarPools();
});

async function ladosDe(doExtrato: readonly string[], doLivro: readonly string[]): Promise<Required<Lados>> {
  const { linhas } = await importarValores(e, doExtrato);
  const movimentacoes: string[] = [];
  for (const valor of doLivro) movimentacoes.push(await movimentacaoDe(e, valor));
  return { linhas, movimentacoes };
}

describe('RN-20: a soma', () => {
  it.each<[string, string[], string[]]>([
    ['1:1', ['-12.90'], ['-12.90']],
    ['1:N', ['-100.00'], ['-33.33', '-33.33', '-33.34']],
    ['N:1', ['0.10', '0.20'], ['0.30']],
    ['N:N', ['-0.01', '-99.99'], ['-50.00', '-50.00']],
    ['entrada menos a tarifa', ['97.10'], ['100.00', '-2.90']],
    ['o maior valor', ['9999999999999.99', '-0.01'], ['9999999999999.98']],
  ])('%s fecha', async (_caso, doExtrato, doLivro) => {
    const id = await conciliar(e, await ladosDe(doExtrato, doLivro));
    const itens = doExtrato.length + doLivro.length;
    expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens, ativos: itens });
  });

  it.each<[string, string[], string[]]>([
    ['um centavo a mais', ['-100.00'], ['-33.33', '-33.33', '-33.35']],
    ['um centavo a menos', ['-100.00'], ['-99.99']],
    ['mesmo valor, sinal trocado', ['-12.90'], ['12.90']],
  ])('%s é recusado', async (_caso, doExtrato, doLivro) => {
    await expect(conciliar(e, await ladosDe(doExtrato, doLivro))).rejects.toMatchObject(SOMA);
  });

  it('sem itens, só com linhas ou só com movimentações é recusado, mesmo somando zero', async () => {
    const { linhas, movimentacoes } = await ladosDe(['-5.00', '5.00'], ['-7.00', '7.00']);
    for (const lados of [{}, { linhas }, { movimentacoes }]) {
      await expect(conciliar(e, lados)).rejects.toMatchObject(FALTA);
    }
  });

  it('itens em vários comandos: só o total conta, e vale para todos', async () => {
    const { linhas, movimentacoes } = await ladosDe(['-10.00', '-5.00'], ['-15.00']);
    const [primeira = '', segunda = ''] = linhas;
    const emPartes = async (partes: readonly string[]): Promise<string> =>
      naSessao(e, async (x) => {
        const id = await conciliando(e, { linhas: partes.slice(0, 1), movimentacoes })(x);
        for (const linha of partes.slice(1)) await inserirItens(e, { conciliacaoId: id, linhas: [linha] }, x);
        return id;
      });
    await expect(emPartes([primeira])).rejects.toMatchObject(SOMA);
    expect(await situacaoDe(await emPartes([primeira, segunda]))).toMatchObject({ ativos: 3 });
  });

  it('SET CONSTRAINTS não abre brecha: o item que entra depois da conferência a refaz', async () => {
    const { linhas, movimentacoes } = await ladosDe(['-10.00'], ['-10.00']);
    const extra = { linhas: [await linhaDe(e, '-0.01')] };
    const burlando = naSessao(e, async (x) => {
      const id = await conciliando(e, { linhas, movimentacoes })(x);
      await x.query('set constraints all immediate');
      await x.query('set constraints all deferred');
      await inserirItens(e, { conciliacaoId: id, ...extra }, x);
    });
    await expect(burlando).rejects.toMatchObject(SOMA);
  });
});

describe('os itens', () => {
  it('cada linha e cada movimentação em uma só conciliação ativa', async () => {
    const { linhas, movimentacaoId } = await parConciliado(e);
    const outra = await ladosDe(['-12.90'], ['-12.90']);
    const comLinha = conciliar(e, { linhas, movimentacoes: outra.movimentacoes });
    await expect(comLinha).rejects.toMatchObject({ code: '23505', constraint: 'conciliacao_itens_linha_uk' });
    const comMovimentacao = conciliar(e, { linhas: outra.linhas, movimentacoes: [movimentacaoId] });
    const constraint = 'conciliacao_itens_movimentacao_uk';
    await expect(comMovimentacao).rejects.toMatchObject({ code: '23505', constraint });
  });

  it('a mesma linha duas vezes na mesma conciliação é recusada', async () => {
    const { linhas, movimentacoes } = await ladosDe(['-5.00'], ['-10.00']);
    const repetida = conciliar(e, { linhas: [...linhas, ...linhas], movimentacoes });
    await expect(repetida).rejects.toMatchObject({ code: '23505', constraint: 'conciliacao_itens_linha_uk' });
  });

  it('o item tem uma linha ou uma movimentação, nunca as duas nem nenhuma', async () => {
    const { linhas, movimentacoes } = await ladosDe(['-5.00'], ['-5.00']);
    for (const [linha, movimentacao] of [
      [linhas[0], movimentacoes[0]],
      [null, null],
    ]) {
      const gravando = naSessao(e, async (x) =>
        x.query(
          `insert into conciliacao_itens (id, organizacao_id, conciliacao_id, conta_id, extrato_linha_id,
                                          movimentacao_id)
           values (gen_random_uuid(), $1, $2, $3, $4, $5)`,
          [e.organizacaoId, await inserirConciliacao(e, x), e.contaId, linha, movimentacao],
        ),
      );
      const constraint = 'conciliacao_itens_lado_ck';
      await expect(gravando).rejects.toMatchObject({ code: '23514', constraint });
    }
  });

  it('item não nasce solto', async () => {
    const lados = await ladosDe(['-5.00'], ['-5.00']);
    const gravando = naSessao(e, async (x) =>
      inserirItens(e, { ...lados, conciliacaoId: await inserirConciliacao(e, x), ativo: false }, x),
    );
    await expect(gravando).rejects.toMatchObject(recusaCom('42501', 'os itens não acompanham'));
  });

  it('conciliação de outra transação não recebe item, ativa ou desfeita', async () => {
    const { id } = await parConciliado(e);
    const mais = await ladosDe(['-5.00'], ['-5.00']);
    const acrescentando = naSessao(e, async (x) => inserirItens(e, { conciliacaoId: id, ...mais }, x));
    await expect(acrescentando).rejects.toMatchObject(recusaCom('42501', 'só na transação que cria'));
  });
});
