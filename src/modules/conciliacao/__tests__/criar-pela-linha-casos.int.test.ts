// S7.7b (QA) · o que falta do parecer em POST /extratos/:linhaId/criar-movimentacao: saldo do dia e
// classificação (17), descrição (18), as recusas herdadas da avulsa, depois de criar (24), a chave (26) e a
// linha já lançada. Não há rota de DRE (S10): o que ela somará é lido do banco. A conta começa com
// R$ 100.000,00; valores em centavos.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  dono,
  encerrarPools,
  inserirAnalitica,
  inserirCentro,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { hashDe, importar } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { auditoriasNa, comCorte } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { FANTASMA } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { centavosEm, estornarOk, incoerenciasNa } from '../../baixas/__tests__/apoio-do-estorno.js';
import { vencerReserva } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { extratoDe, linhaDe } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import {
  avulsa,
  conciliarOk,
  desfazerConciliacao,
  linhas,
  recusadoSemGravar,
  resumo,
} from './apoio-da-conciliacao.js';
import {
  ajustePelaLinha,
  criacaoRecusada,
  criadaDe,
  criarOk,
  criarPelaLinha,
  livroNa,
} from './apoio-da-criacao.js';
import { type Cena, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { carregar, novaLinha } from './carga-direta.js';

const app = novaApp();
const SALDO = 10_000_000n;
const TARIFA = -1_290n;
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const uma = async (centavos = TARIFA): Promise<string> => (await linhas(cena, centavos))[0] ?? '';

/** Uma linha com data e descrição livres. */
async function linhaCom(dados: { data?: string; valor?: string; descricao?: string }): Promise<string> {
  const importacao = await importar(cena, [{ ...dados, impressao_digital: hashDe(String(Math.random())) }]);
  const { rows } = await dono.query<{ id: string }>(
    'select id from extrato_linhas where importacao_id = $1',
    [importacao],
  );
  return rows[0]?.id ?? '';
}

/** O que a DRE somará: por mês da data efetiva, com sinal, sem a natureza patrimonial (D84 c, e). */
async function resultadoPorMes(): Promise<Record<string, number>> {
  const { rows } = await dono.query<{ mes: string; centavos: number }>(
    `select to_char(m.data_efetiva, 'YYYY-MM') as mes,
            (sum(case m.sentido when 'entrada' then c.valor else -c.valor end) * 100)::int as centavos
       from movimentacao_classificacoes c
       join movimentacoes m on m.id = c.movimentacao_id
       join categorias g on g.id = c.categoria_id
      where m.organizacao_id = $1 and g.natureza <> 'patrimonial' group by 1`,
    [cena.empresa],
  );
  return Object.fromEntries(rows.map(({ mes, centavos }) => [mes, centavos]));
}

describe('RN-02: saldo, extrato por dia e classificação', () => {
  it('17: linha de 30/11 criada em dezembro conta em novembro, no saldo e na classificação', async () => {
    const linha = await linhaCom({ data: '2026-11-30' });
    const { movimentacao } = await criarOk(cena, linha);
    const novembro = await extratoDe(cena, ['2026-11-01', '2026-11-30']);
    expect(novembro.dias).toEqual([
      { data: '2026-11-30', entradas: '0.00', saidas: '12.90', quantidade: 1, saldo: '99987.10' },
    ]);
    expect(await extratoDe(cena, ['2026-12-01', '2026-12-31'])).toMatchObject({
      saldoAnterior: '99987.10',
      saldoFinal: '99987.10',
      dias: [],
    });
    expect(await resultadoPorMes()).toEqual({ '2026-11': -1_290 });
    expect(await linhaDe(cena, movimentacao.id)).toMatchObject({
      origem: 'conciliacao',
      dataEfetiva: '2026-11-30',
      categoria: { id: cena.categoriaId },
    });
  });

  it('1 a 4: tarifa e rendimento entram no resultado do mês; os ajustes, só no saldo', async () => {
    const [saida = '', entrada = '', menos = '', mais = ''] = await linhas(
      cena,
      TARIFA,
      7_750n,
      -1_265n,
      1_000n,
    );
    await criarOk(cena, saida);
    await criarOk(cena, entrada, { tipo: 'rendimento' });
    await criarOk(cena, menos, ajustePelaLinha(cena));
    await criarOk(cena, mais, ajustePelaLinha(cena));
    expect(await resultadoPorMes()).toEqual({ '2026-12': 7_750 - 1_290 });
    expect(await centavosEm(cena.contaId)).toBe(SALDO - 1_290n + 7_750n - 1_265n + 1_000n);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('o centro de custo vai para a resposta, a classificação do valor inteiro e a auditoria', async () => {
    const centroDeCustoId = await inserirCentro({ organizacaoId: cena.empresa });
    const { movimentacao } = await criarOk(cena, await uma(), { centroDeCustoId });
    expect(movimentacao.centroDeCustoId).toBe(centroDeCustoId);
    const { rows } = await dono.query(
      `select componente, categoria_id as categoria, centro_custo_id as centro, valor::text as valor
         from movimentacao_classificacoes where movimentacao_id = $1`,
      [movimentacao.id],
    );
    expect(rows).toEqual([
      { componente: 'valor', categoria: cena.categoriaId, centro: centroDeCustoId, valor: '12.90' },
    ]);
    const [auditoria] = await auditoriasNa(cena.empresa);
    expect(auditoria).toMatchObject({ depois: { categoriaId: cena.categoriaId, centroDeCustoId } });
  });
});

describe('recusas', () => {
  it('18: a descrição é a do corpo, com a linha sem texto ou com 500 caracteres; sem ela, 400', async () => {
    for (const descricao of ['', 'X'.repeat(500)]) {
      const linha = await linhaCom({ descricao });
      expect(await criacaoRecusada(cena, linha, { descricao: undefined })).toMatchObject({
        status: 400,
        codigo: 'validacao',
      });
      const { movimentacao } = await criarOk(cena, linha, { descricao: 'D'.repeat(200) });
      expect(movimentacao.descricao).toBe('D'.repeat(200));
    }
  });

  it('12: categoria e centro que a avulsa manual recusaria', async () => {
    const linha = await uma();
    const doisIds = { categoriaId: FANTASMA, centroDeCustoId: FANTASMA };
    expect(await criacaoRecusada(cena, linha, doisIds)).toMatchObject({ codigo: 'categoria_inexistente' });
    expect(await criacaoRecusada(cena, linha, { centroDeCustoId: FANTASMA })).toMatchObject({
      status: 422,
      codigo: 'centro_custo_inexistente',
    });
    const financeira = await inserirAnalitica({ organizacaoId: cena.empresa, natureza: 'financeira' });
    await dono.query('update categorias set ativo = false where id = $1', [financeira]);
    expect(await criacaoRecusada(cena, linha, { categoriaId: financeira })).toMatchObject({
      status: 422,
      codigo: 'categoria_inativa',
    });
    const ajuste = ajustePelaLinha(cena, { categoriaId: cena.categoriaId });
    expect(await criacaoRecusada(cena, linha, ajuste)).toMatchObject({
      codigo: 'categoria_natureza_incompativel',
    });
  });

  // A importação ignora linha de antes do corte e o banco não muda o corte depois dela: só gravada direto.
  it('linha de amanhã em diante e linha de antes do corte da conta', async () => {
    const futura = await linhaCom({ data: '2099-01-01' });
    expect(await criacaoRecusada(cena, futura)).toMatchObject({ status: 422, codigo: 'data_efetiva_futura' });
    const { outraContaId: contaId } = cena;
    await comCorte(contaId, '2026-12-01');
    const antiga = novaLinha({ data: '2026-11-30' });
    await carregar({ ...cena, contaId }, { linhas: [antiga] });
    expect(await criacaoRecusada(cena, antiga.id)).toMatchObject({
      status: 422,
      codigo: 'movimentacao_antes_do_corte',
    });
  });
});

describe('RN-18, 26: a Idempotency-Key', () => {
  const comChave = async (linha: string, chave: string, corpo: object = {}): Promise<Response> =>
    criarPelaLinha(cena, linha, { chave, corpo });

  it('mesma chave e corpo: a mesma resposta; outro corpo ou outra linha: 409', async () => {
    const [linha = '', outra = ''] = await linhas(cena, TARIFA, TARIFA);
    const chave = novaChave('pela-linha');
    const primeira = await comChave(linha, chave);
    const segunda = await comChave(linha, chave);
    expect(criadaDe(segunda)).toEqual(criadaDe(primeira));
    expect(primeira.headers['idempotent-replayed']).toBeUndefined();
    expect(segunda.headers['idempotent-replayed']).toBe('true');

    const categoriaId = await inserirAnalitica({ organizacaoId: cena.empresa, natureza: 'financeira' });
    const conflito = { status: 409, codigo: 'idempotencia_conflito' };
    const comOutraCategoria = async (): Promise<Response> => comChave(linha, chave, { categoriaId });
    expect(await recusadoSemGravar(cena, comOutraCategoria)).toMatchObject(conflito);
    expect(await recusadoSemGravar(cena, async () => comChave(outra, chave))).toMatchObject(conflito);
    expect(await livroNa(cena.empresa)).toHaveLength(1);
    expect(await centavosEm(cena.contaId)).toBe(SALDO + TARIFA);
  });

  it('chave vencida ou apagada: a linha já conciliada recusa, e em outra linha o livro recusa', async () => {
    const [linha = '', outra = ''] = await linhas(cena, TARIFA, TARIFA);
    const chave = novaChave('pela-linha');
    const { conciliacao, movimentacao } = criadaDe(await comChave(linha, chave));
    await vencerReserva(chave);
    const repetir = async (): Promise<Response> => comChave(linha, chave);
    expect(await recusadoSemGravar(cena, repetir)).toMatchObject({
      status: 409,
      codigo: 'linha_ja_conciliada',
    });
    await dono.query('delete from idempotencia where chave = $1', [chave]);
    expect(await recusadoSemGravar(cena, repetir)).toMatchObject({ codigo: 'linha_ja_conciliada' });
    await dono.query('delete from idempotencia where chave = $1', [chave]);
    expect(await recusadoSemGravar(cena, async () => comChave(outra, chave))).toMatchObject({
      status: 409,
      codigo: 'idempotencia_conflito',
    });

    await desfazerConciliacao(cena, conciliacao.id);
    await dono.query('delete from idempotencia where chave = $1', [chave]);
    expect(await recusadoSemGravar(cena, repetir)).toEqual({
      status: 409,
      codigo: 'linha_ja_lancada',
      detalhes: { linhaId: linha, movimentacaoId: movimentacao.id },
    });
    expect(await centavosEm(cena.contaId)).toBe(SALDO + TARIFA);
  });
});

describe('RN-19: depois de desfazer a conciliação', () => {
  const jaLancada = (linhaId: string, movimentacaoId: string): object => ({
    status: 409,
    codigo: 'linha_ja_lancada',
    detalhes: { linhaId, movimentacaoId },
  });

  it('24: desfazer não muda o saldo; estornar devolve; lançar de novo desconta uma vez só', async () => {
    const linha = await uma();
    const { movimentacao, conciliacao } = await criarOk(cena, linha);
    await desfazerConciliacao(cena, conciliacao.id);
    expect(await centavosEm(cena.contaId)).toBe(SALDO + TARIFA);
    await estornarOk(cena, movimentacao.id);
    expect(await centavosEm(cena.contaId)).toBe(SALDO);

    const outra = await criarOk(cena, linha);
    await desfazerConciliacao(cena, outra.conciliacao.id);
    // A estornada não conta: a que vale é a segunda.
    expect(await criacaoRecusada(cena, linha)).toEqual(jaLancada(linha, outra.movimentacao.id));
    expect(await centavosEm(cena.contaId)).toBe(SALDO + TARIFA);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('a saída sem estorno: conciliar de novo a linha com a mesma movimentação', async () => {
    const linha = await uma();
    const { movimentacao, conciliacao } = await criarOk(cena, linha);
    await desfazerConciliacao(cena, conciliacao.id);
    await conciliarOk(cena, { linhas: [linha], movs: [movimentacao.id] });
    expect(await criacaoRecusada(cena, linha)).toMatchObject({ codigo: 'linha_ja_conciliada' });
    expect(await livroNa(cena.empresa)).toHaveLength(1);
  });

  it('reconciliada com outra linha, libera a primeira; solta de novo, segura as duas', async () => {
    const [linha = '', outra = ''] = await linhas(cena, TARIFA, TARIFA);
    const { movimentacao, conciliacao } = await criarOk(cena, linha);
    await desfazerConciliacao(cena, conciliacao.id);
    const segunda = await conciliarOk(cena, { linhas: [outra], movs: [movimentacao.id] });
    await desfazerConciliacao(cena, segunda.id);
    for (const linhaId of [linha, outra]) {
      expect(await criacaoRecusada(cena, linhaId)).toEqual(jaLancada(linhaId, movimentacao.id));
    }
    await conciliarOk(cena, { linhas: [outra], movs: [movimentacao.id] });
    await criarOk(cena, linha);
    expect(await centavosEm(cena.contaId)).toBe(SALDO + 2n * TARIFA);
  });

  it('em conciliação de várias: só segura as linhas que estiveram com a criada', async () => {
    const [linha = '', junta = '', alheia = ''] = await linhas(cena, TARIFA, -500n, TARIFA);
    const { movimentacao, conciliacao } = await criarOk(cena, linha);
    await desfazerConciliacao(cena, conciliacao.id);
    const movs = [movimentacao.id, await avulsa(cena, -500n)];
    const varias = await conciliarOk(cena, { linhas: [linha, junta], movs });
    await desfazerConciliacao(cena, varias.id);
    expect(await criacaoRecusada(cena, junta)).toEqual(jaLancada(junta, movimentacao.id));
    expect(resumo(await criarPelaLinha(cena, alheia))).toBe('201');
  });
});
