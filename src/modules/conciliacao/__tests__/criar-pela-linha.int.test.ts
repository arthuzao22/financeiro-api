// S7.7b · POST /extratos/:linhaId/criar-movimentacao: os três tipos, a aprovação (D90, D99), as recusas, a linha já
// lançada e o tudo ou nada. Os números são os cenários do parecer. A conta começa com R$ 100.000,00; valores em
// centavos.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { perdasDeAcesso } from '../../auth/__tests__/perdas-de-acesso.js';
import { auditoriasNa, JUSTIFICATIVA, lancar } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import {
  centavosEm,
  estornarOk,
  incoerenciasNa,
  pedirEstorno,
} from '../../baixas/__tests__/apoio-do-estorno.js';
import { comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ativasNa,
  auditoriasDaConciliacao,
  conciliarOk,
  desfazerConciliacao,
  desfazerImportacao,
  linhas,
  recusadoSemGravar,
  resumo,
  retratoDa,
} from './apoio-da-conciliacao.js';
import {
  ajustePelaLinha,
  comRegra,
  criacaoRecusada,
  criadaDe,
  criarOk,
  criarPelaLinha,
  livroNa,
} from './apoio-da-criacao.js';
import { type Cena, noExtrato, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';

const app = novaApp();
const SALDO = 10_000_000n;
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const uma = async (centavos: bigint): Promise<string> => (await linhas(cena, centavos))[0] ?? '';

describe('RN-01, RN-20: caminho feliz', () => {
  it.each([
    { n: 1, centavos: -1_290n, tipo: 'tarifa', sentido: 'saida', valor: '12.90' },
    { n: 2, centavos: 7_750n, tipo: 'rendimento', sentido: 'entrada', valor: '77.50' },
    { n: 3, centavos: 1_000n, tipo: 'ajuste_saldo', sentido: 'entrada', valor: '10.00' },
    { n: 4, centavos: -1_265n, tipo: 'ajuste_saldo', sentido: 'saida', valor: '12.65' },
  ])('$n: $tipo ($sentido) nasce da linha e já conciliado', async ({ centavos, tipo, sentido, valor }) => {
    const [linha = ''] = await noExtrato(cena, [{ centavos, dia: 15, descricao: 'SEGREDO DO BANCO' }]);
    const corpo = tipo === 'ajuste_saldo' ? ajustePelaLinha(cena) : { tipo };
    const { movimentacao, conciliacao } = await criarOk(cena, linha, corpo);
    const { id } = movimentacao;
    const { contaId } = cena;
    const doDinheiro = { tipo, sentido, valor };
    expect(movimentacao).toMatchObject({
      ...doDinheiro,
      contaId,
      dataEfetiva: '2026-12-15',
      descricao: 'Cesta de serviços',
      acoesPermitidas: [],
    });
    const total = centavos < 0n ? `-${valor}` : valor;
    expect(conciliacao).toMatchObject({
      contaId,
      status: 'ativa',
      linhaIds: [linha],
      movimentacaoIds: [id],
      total,
    });

    expect(await livroNa(cena.empresa)).toEqual([
      { id, ...doDinheiro, data: '2026-12-15', origem: 'conciliacao' },
    ]);
    expect(await centavosEm(contaId)).toBe(SALDO + centavos);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);

    const auditorias = [await auditoriasNa(cena.empresa), await auditoriasDaConciliacao(cena.empresa)];
    const depois = { origem: 'conciliacao', extratoLinhaId: linha, descricao: 'Cesta de serviços' };
    const justificativa = tipo === 'ajuste_saldo' ? { justificativa: JUSTIFICATIVA } : {};
    expect(auditorias).toMatchObject([
      [{ entidade: id, depois: { ...doDinheiro, ...depois, ...justificativa } }],
      [{ acao: 'conciliacao.conciliar', id: conciliacao.id }],
    ]);
    expect(JSON.stringify(auditorias)).not.toContain('SEGREDO DO BANCO');
  });

  it('23: conciliada, não se estorna', async () => {
    const { movimentacao } = await criarOk(cena, await uma(-1_290n));
    const { id } = movimentacao;
    const recusa = await recusadoSemGravar(cena, async () => pedirEstorno(cena, { id }));
    expect(recusa.codigo).toBe('movimentacao_conciliada');
  });
});

describe('D90, D99: a aprovação', () => {
  const EXIGE = { status: 422, codigo: 'saida_exige_aprovacao', detalhes: {} };

  it('5 e 8: 50.000,00 é recusado como ajuste e aceito como tarifa, na mesma regra', async () => {
    await comRegra(cena, '5000.00');
    const linha = await uma(-5_000_000n);
    expect(await criacaoRecusada(cena, linha, ajustePelaLinha(cena))).toEqual(EXIGE);
    await criarOk(cena, linha);
    expect(await centavosEm(cena.contaId)).toBe(SALDO - 5_000_000n);
  });

  it('6: o ajuste passa com 4.999,99 e é recusado com 5.000,00; o de entrada não consulta a regra', async () => {
    await comRegra(cena, '5000.00');
    const [passa = '', recusa = '', entrada = ''] = await linhas(cena, -499_999n, -500_000n, 500_000n);
    await criarOk(cena, passa, ajustePelaLinha(cena));
    expect(await criacaoRecusada(cena, recusa, ajustePelaLinha(cena))).toEqual(EXIGE);
    await criarOk(cena, entrada, ajustePelaLinha(cena));
  });

  it('7: com regra sem mínimo, a tarifa da linha passa e a mesma, manual, continua recusada', async () => {
    await comRegra(cena, null);
    await criarOk(cena, await uma(-1_290n));
    const manual = { valor: '12.90', dataEfetiva: '2026-12-10' };
    expect(await recusadoSemGravar(cena, async () => lancar(cena, manual))).toEqual(EXIGE);
  });
});

describe('recusas', () => {
  it('D84 c, 9: o tipo não combina com o sentido da linha', async () => {
    const [entrada = '', saida = ''] = await linhas(cena, 1_290n, -1_290n);
    expect(await criacaoRecusada(cena, entrada)).toEqual({
      status: 422,
      codigo: 'linha_sentido_incompativel',
      detalhes: { linhaId: entrada, tipo: 'tarifa', sentido: 'entrada' },
    });
    expect(await criacaoRecusada(cena, saida, { tipo: 'rendimento' })).toEqual({
      status: 422,
      codigo: 'linha_sentido_incompativel',
      detalhes: { linhaId: saida, tipo: 'rendimento', sentido: 'saida' },
    });
  });

  it('RN-01, RN-17, 10 a 12: campo da linha no corpo, ajuste sem justificativa e natureza errada', async () => {
    const linha = await uma(-1_290n);
    expect(await criacaoRecusada(cena, linha, { valor: '1.00' })).toMatchObject({ codigo: 'validacao' });
    for (const justificativa of [undefined, 'Nove letr']) {
      const corpo = ajustePelaLinha(cena, { justificativa });
      expect(await criacaoRecusada(cena, linha, corpo)).toMatchObject({
        codigo: 'justificativa_obrigatoria',
      });
    }
    const patrimonial = { categoriaId: cena.patrimonialId };
    expect(await criacaoRecusada(cena, linha, patrimonial)).toMatchObject({
      status: 422,
      codigo: 'categoria_natureza_incompativel',
    });
  });

  it('RN-20, D97, D102, 13 a 16: conta inativa, linha anulada, já conciliada e inexistente', async () => {
    const [conciliada = '', livre = ''] = await linhas(cena, -1_290n, -1_290n);
    await criarOk(cena, conciliada);
    expect(await criacaoRecusada(cena, conciliada)).toEqual({
      status: 409,
      codigo: 'linha_ja_conciliada',
      detalhes: { linhaIds: [conciliada] },
    });
    await dono.query('update contas_financeiras set ativo = false where id = $1', [cena.contaId]);
    const { contaId } = cena;
    expect(await criacaoRecusada(cena, livre)).toEqual({
      status: 422,
      codigo: 'conta_inativa',
      detalhes: { contaId },
    });
    await dono.query('update contas_financeiras set ativo = true where id = $1', [cena.contaId]);

    const anulada = await uma(-1_290n);
    expect((await desfazerImportacao(cena, anulada)).status).toBe(200);
    expect(await criacaoRecusada(cena, anulada)).toEqual({
      status: 422,
      codigo: 'extrato_linha_anulada',
      detalhes: { linhaIds: [anulada] },
    });
    expect(await criacaoRecusada(cena, randomUUID())).toMatchObject({
      status: 404,
      codigo: 'nao_encontrado',
    });
  });
});

describe('RN-19: a linha que já foi lançada e desconciliada', () => {
  it('25: 409 linha_ja_lancada até o lançamento ser estornado; a mesma chave nunca lança de novo', async () => {
    const linha = await uma(-1_290n);
    const chave = novaChave('pela-linha');
    const { movimentacao, conciliacao } = criadaDe(await criarPelaLinha(cena, linha, { chave }));
    await desfazerConciliacao(cena, conciliacao.id);
    const detalhes = { linhaId: linha, movimentacaoId: movimentacao.id };
    expect(await criacaoRecusada(cena, linha)).toEqual({ status: 409, codigo: 'linha_ja_lancada', detalhes });

    await estornarOk(cena, movimentacao.id);
    await dono.query('delete from idempotencia where chave = $1', [chave]);
    const mesmaChave = await recusadoSemGravar(cena, async () => criarPelaLinha(cena, linha, { chave }));
    expect(mesmaChave).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    await criarOk(cena, linha);
    expect(await centavosEm(cena.contaId)).toBe(SALDO - 1_290n);
  });

  it('a movimentação manual desconciliada não impede, nem a que já está em outra conciliação', async () => {
    const [linha = '', outra = ''] = await linhas(cena, -1_290n, -1_290n);
    const manual = await lancar(cena, { valor: '12.90', dataEfetiva: '2026-12-10' });
    expect(manual.status).toBe(201);
    const [{ id: manualId } = { id: '' }] = await livroNa(cena.empresa);
    const primeira = await conciliarOk(cena, { linhas: [linha], movs: [manualId] });
    await desfazerConciliacao(cena, primeira.id);

    const { movimentacao, conciliacao } = await criarOk(cena, linha);
    await desfazerConciliacao(cena, conciliacao.id);
    await conciliarOk(cena, { linhas: [outra], movs: [movimentacao.id] });
    await criarOk(cena, linha);
  });
});

describe('RN-18, 27 a 29: tudo ou nada', () => {
  it('duas pessoas na mesma linha: um 201 e um 409 com a linha relida; uma movimentação', async () => {
    const linha = await uma(-1_290n);
    const criar = async (): ReturnType<typeof criarPelaLinha> => criarPelaLinha(cena, linha);
    const [primeira, segunda] = await emOrdem(travaDaConta(cena.contaId), criar, criar);
    expect([primeira, segunda].map(resumo)).toEqual(['201', '409 linha_ja_conciliada']);
    expect(segunda.body).toMatchObject({ erro: { detalhes: { linhaIds: [linha] } } });
    expect(await livroNa(cena.empresa)).toHaveLength(1);
    expect(await ativasNa(cena.empresa)).toBe(1);
    expect(await centavosEm(cena.contaId)).toBe(SALDO - 1_290n);
  });

  it('falha ao gravar a conciliação: nem movimentação, nem saldo, nem auditoria', async () => {
    const linha = await uma(-1_290n);
    await dono.query(`create function falhar_no_teste() returns trigger language plpgsql as
      $$ begin raise exception 'falha do teste'; end $$`);
    await dono.query(`create trigger falhar_no_teste before insert on conciliacao_itens
      for each row execute function falhar_no_teste()`);
    try {
      expect(await criacaoRecusada(cena, linha)).toMatchObject({ status: 500 });
    } finally {
      await dono.query('drop function falhar_no_teste() cascade');
    }
    await criarOk(cena, linha);
  });

  const perdas = ['bancario.movimentar', 'conciliacao.operar'].flatMap((permissao) =>
    perdasDeAcesso(permissao).map(([caso, perda, esperado]) => ({ permissao, caso, perda, esperado })),
  );
  it.each(perdas)('$caso ($permissao) na espera → $esperado, e nada gravado', async ({ perda, esperado }) => {
    const linha = await uma(-1_290n);
    const antes = await retratoDa(cena);
    const resposta = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
      const pedido = criarPelaLinha(cena, linha);
      await quemEspera(pid);
      await perda(cena.empresa);
      await soltar();
      return pedido;
    });
    expect(resumo(resposta)).toBe(esperado);
    expect(await retratoDa(cena)).toEqual(antes);
  });

  it.each(['bancario.movimentar', 'conciliacao.operar'])('sem %s desde o começo → 403', async (permissao) => {
    const linha = await uma(-1_290n);
    const negar = 'update organizacao_usuarios set permissoes_negadas = array[$2] where organizacao_id = $1';
    await dono.query(negar, [cena.empresa, permissao]);
    expect(await criacaoRecusada(cena, linha)).toMatchObject({ status: 403, codigo: 'sem_permissao' });
  });
});
