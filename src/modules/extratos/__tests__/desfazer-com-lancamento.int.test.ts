// S7.8a · RN-07c: a importação não se desfaz enquanto houver lançamento solto nascido dela, ou o arquivo
// reimportado lançaria o mesmo dinheiro de novo. A conta começa com R$ 100.000,00; valores em centavos.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { centavosEm, estornarOk, incoerenciasNa } from '../../baixas/__tests__/apoio-do-estorno.js';
import {
  avulsa,
  conciliarOk,
  desfazerImportacao,
  linhas,
  resumo,
} from '../../conciliacao/__tests__/apoio-da-conciliacao.js';
import { criarOk } from '../../conciliacao/__tests__/apoio-da-criacao.js';
import { type Cena, novaCenaDeConciliacao } from '../../conciliacao/__tests__/apoio-das-sugestoes.js';
import {
  acoesNa,
  passarPor,
  presaPor,
  SALDO,
  soltaDe,
  TARIFA,
  umaLinha,
} from './apoio-do-lancamento-solto.js';

const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const desfazer = async (linhaId: string): Promise<string> => resumo(await desfazerImportacao(cena, linhaId));

describe('RN-07c, D97: o lançamento solto segura a importação', () => {
  it('16, 17 e 26: recusada até estornar; reimportada e relançada, o saldo desconta uma vez', async () => {
    const linha = await umaLinha(cena);
    const id = await soltaDe(cena, linha);
    await presaPor(cena, linha, [id]);
    expect(await centavosEm(cena.contaId)).toBe(SALDO + TARIFA);

    await estornarOk(cena, id);
    expect(await acoesNa(cena, linha)).toEqual(['desfazer']);
    expect(await desfazer(linha)).toBe('200');
    await criarOk(cena, await umaLinha(cena));
    expect(await centavosEm(cena.contaId)).toBe(SALDO + TARIFA);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('18: conciliada de novo com a mesma linha, a recusa volta a ser a da conciliação', async () => {
    const linha = await umaLinha(cena);
    const id = await soltaDe(cena, linha);
    await conciliarOk(cena, { linhas: [linha], movs: [id] });
    expect(await desfazer(linha)).toBe('422 importacao_com_conciliacao');
    expect(await acoesNa(cena, linha)).toEqual([]);
  });

  it('19 a 21: ligada a linha de outra importação, não segura esta; solta, segura as duas', async () => {
    const [origem, outra] = [await umaLinha(cena), await umaLinha(cena)];
    const id = await soltaDe(cena, origem);
    await passarPor(cena, [outra], [id]);
    await presaPor(cena, origem, [id]);
    await presaPor(cena, outra, [id]);

    await conciliarOk(cena, { linhas: [outra], movs: [id] });
    expect(await acoesNa(cena, origem)).toEqual(['desfazer']);
    expect(await desfazer(origem)).toBe('200');
    expect(await desfazer(outra)).toBe('422 importacao_com_conciliacao');
    expect(await centavosEm(cena.contaId)).toBe(SALDO + TARIFA);
  });

  it('N:N desfeita mais de uma vez, com linhas da mesma importação: cada uma conta uma vez', async () => {
    const doExtrato = await linhas(cena, -100n, -200n, -300n);
    const ids: string[] = [];
    for (const linha of doExtrato) ids.push(await soltaDe(cena, linha));
    await passarPor(cena, doExtrato, ids);
    await passarPor(cena, doExtrato, ids);
    await presaPor(cena, doExtrato[0] ?? '', ids);
  });
});

describe('o que não segura', () => {
  it('23: a movimentação manual que ficou solta', async () => {
    const linha = await umaLinha(cena);
    await passarPor(cena, [linha], [await avulsa(cena, TARIFA)]);
    expect(await acoesNa(cena, linha)).toEqual(['desfazer']);
    expect(await desfazer(linha)).toBe('200');
    expect(await centavosEm(cena.contaId)).toBe(SALDO + TARIFA);
  });

  it('o lançamento solto de outra importação da mesma conta', async () => {
    const [linha, vizinha] = [await umaLinha(cena), await umaLinha(cena)];
    const id = await soltaDe(cena, vizinha);
    expect(await desfazer(linha)).toBe('200');
    await presaPor(cena, vizinha, [id]);
  });
});
