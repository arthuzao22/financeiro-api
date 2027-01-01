// S7.9c · o que falta conciliar, pela rota: os cenários 1 a 5, 12, 13 e 15 do parecer.
import { afterAll, beforeEach, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { centavosEm, estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import { linhaDe, paginaDe } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { conciliarOk, desfazerOk } from './apoio-da-conciliacao.js';
import { ajustePelaLinha, criarOk } from './apoio-da-criacao.js';
import { type Cena, pagamento } from './apoio-das-sugestoes.js';
import { linhasDoExtrato } from './apoio-da-listagem.js';
import {
  lmn,
  novaBase,
  pendentesDe,
  pendentesNoLivroDe,
  situacaoNoLivro,
  umaLinha,
} from './apoio-dos-pendentes.js';

const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaBase(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

it('cenário 1: só a base, tudo zerado; todas as contas vêm, por id, com o período de quem tem extrato', async () => {
  expect(await lmn(cena)).toBe('L0 M0 N0');
  expect((await linhasDoExtrato(cena)).map(({ situacao }) => situacao)).toEqual(['conciliada', 'conciliada']);
  const { rows } = await dono.query<{ id: string }>(
    'select id from contas_financeiras where organizacao_id = $1 order by id',
    [cena.empresa],
  );
  const ids = rows.map(({ id }) => id);
  const { contas } = await pendentesDe(cena);
  expect(contas).toEqual(
    ids.map((contaId) => ({
      contaId,
      ativa: true,
      periodo: contaId === cena.contaId ? { inicio: '2026-12-01', fim: '2026-12-20' } : null,
      linhasPendentes: 0,
    })),
  );
  expect((await pendentesNoLivroDe(cena)).contas.map(({ contaId }) => contaId)).toEqual(ids);
});

it('cenários 2 a 5: pagamento, a linha dele, conciliar e desfazer', async () => {
  const mov = await pagamento(cena, 100_000n);
  expect(await lmn(cena)).toBe('L0 M1 N0');
  expect(await centavosEm(cena.contaId)).toBe(905_000n);

  const linha = await umaLinha(cena, -100_000n, 11);
  expect(await lmn(cena)).toBe('L1 M1 N0');

  const { id } = await conciliarOk(cena, { linhas: [linha], movs: [mov] });
  expect(await lmn(cena)).toBe('L0 M0 N0');
  expect(await linhaDe(cena, mov)).toMatchObject({ situacaoConciliacao: 'conciliada', acoesPermitidas: [] });

  await desfazerOk(cena, id);
  expect(await lmn(cena)).toBe('L1 M1 N0');
  expect(await linhaDe(cena, mov)).toMatchObject({
    situacaoConciliacao: 'pendente',
    acoesPermitidas: ['estornar'],
  });
  expect(await centavosEm(cena.contaId)).toBe(905_000n);
});

it('cenários 12 e 13: o par livre não precisa; com a original conciliada, o estorno fica pendente', async () => {
  const mov = await pagamento(cena, 100_000n);
  const { estorno } = await estornarOk(cena, mov, { dataEfetiva: '2026-12-12' });
  expect(await lmn(cena)).toBe('L0 M0 N0');
  expect([await situacaoNoLivro(cena, mov), await situacaoNoLivro(cena, estorno.id)]).toEqual([
    'nao_precisa',
    'nao_precisa',
  ]);

  const linha = await umaLinha(cena, -100_000n, 10);
  await conciliarOk(cena, { linhas: [linha], movs: [mov] });
  expect(await lmn(cena)).toBe('L0 M1 N0');
  expect(await situacaoNoLivro(cena, estorno.id)).toBe('pendente');
  // O estorno sozinho na página: a original conciliada está fora dela.
  const { dados } = await paginaDe(cena, { contaId: cena.contaId, tipo: 'estorno' });
  expect(dados.map(({ id, situacaoConciliacao }) => [id, situacaoConciliacao])).toEqual([
    [estorno.id, 'pendente'],
  ]);
  expect(await centavosEm(cena.contaId)).toBe(1_005_000n);
});

it.each(['tarifa', 'ajuste_saldo'])(
  'cenário 15: %s criada pela linha e solta é nascida do extrato',
  async (tipo) => {
    const linha = await umaLinha(cena, -1_290n, 15);
    const corpo = tipo === 'tarifa' ? {} : ajustePelaLinha(cena);
    const { movimentacao, conciliacao } = await criarOk(cena, linha, corpo);
    expect(await lmn(cena)).toBe('L0 M0 N0');
    await desfazerOk(cena, conciliacao.id);
    expect(await lmn(cena)).toBe('L1 M1 N1');
    expect(await situacaoNoLivro(cena, movimentacao.id)).toBe('pendente');
    expect(await centavosEm(cena.contaId)).toBe(1_003_710n);
  },
);

it('o filtro pagina e combina com os outros', async () => {
  const [antiga, nova] = [await pagamento(cena, 700n, 5), await pagamento(cena, 700n, 6)];
  const filtro = { situacaoConciliacao: 'pendente', contaId: cena.contaId, limite: 1 };
  const primeira = await paginaDe(cena, filtro);
  const segunda = await paginaDe(cena, { ...filtro, cursor: primeira.meta.proximoCursor });
  expect([...primeira.dados, ...segunda.dados].map(({ id }) => id)).toEqual([nova, antiga]);
  expect(segunda.meta.proximoCursor).toBeNull();
  expect((await paginaDe(cena, { ...filtro, fim: '2026-12-05' })).dados.map(({ id }) => id)).toEqual([
    antiga,
  ]);
  expect((await paginaDe(cena, { ...filtro, contaId: cena.outraContaId })).dados).toEqual([]);

  const { id: conciliacaoId } = await conciliarOk(cena, {
    linhas: [await umaLinha(cena, -700n, 6)],
    movs: [nova],
  });
  const daConciliacao = async (situacaoConciliacao: string): Promise<string[]> =>
    (await paginaDe(cena, { conciliacaoId, situacaoConciliacao })).dados.map(({ id }) => id);
  expect(await daConciliacao('conciliada')).toEqual([nova]);
  expect(await daConciliacao('pendente')).toEqual([]);
});
