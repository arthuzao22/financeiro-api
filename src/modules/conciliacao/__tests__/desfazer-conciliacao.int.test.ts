// S7.8b · POST /conciliacao/:id/desfazer pela rota (RN-19): o que volta, o que não muda, quem pode e o
// encadeamento com lançar pela linha e desfazer a importação. Dinheiro em centavos, com sinal.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { situacaoDe } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import {
  criarUsuario,
  encerrarTudo,
  entrar,
  novaApp,
  type OpcoesVinculo,
  type SessaoWeb,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { perdasDeAcesso } from '../../auth/__tests__/perdas-de-acesso.js';
import { estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import { comPausa, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  auditoriasDaConciliacao,
  avulsa,
  avulsas,
  type Conciliada,
  conciliadaDe,
  conciliar,
  conciliarOk,
  conteudoDa,
  desfazerImportacao,
  desfazerOk,
  desfeitaDe,
  JUSTIFICATIVA_DE_DESFAZER,
  linhas,
  pedirDesfazer,
  recusada,
  recusadoSemGravar,
  resumo,
} from './apoio-da-conciliacao.js';
import { ajustePelaLinha, criacaoRecusada, criadaDe, criarOk, criarPelaLinha } from './apoio-da-criacao.js';
import { type Cena, novaCenaDeConciliacao, pagamento, tudo } from './apoio-das-sugestoes.js';
import { aceitar, aceitasDe, novosPares } from './apoio-do-aceite.js';
import { novaAppSemRls } from './app-sem-rls.js';

const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const pendentes = async (): Promise<string[]> =>
  (await tudo(cena, 200)).itens.map(({ linha }) => linha.id).sort();

const sessaoDe = async (opcoes: OpcoesVinculo): Promise<SessaoWeb> => {
  const usuario = await criarUsuario();
  await vincular(cena.empresa, usuario.id, opcoes);
  return entrar(app, usuario.email);
};

const parOk = async (centavos = -1_290n): Promise<Conciliada> =>
  conciliarOk(cena, { linhas: await linhas(cena, centavos), movs: [await avulsa(cena, centavos)] });

/** Tudo menos o outbox, em que o executor publica a mudança. */
const intocado = async (): Promise<unknown> =>
  Object.entries(await conteudoDa(cena.empresa)).filter(([tabela]) => tabela !== 'eventos_outbox');

describe('RN-19: volta inteira, sem mudar saldo, livro, título, parcela nem extrato', () => {
  it('1:1 com uma baixa; a linha volta a pendente, e os mesmos conciliam de novo', async () => {
    const [linha = ''] = await linhas(cena, -100_000n);
    const pago = await pagamento(cena, 100_000n);
    const criada = await conciliarOk(cena, { linhas: [linha], movs: [pago] });
    expect(criada.acoesPermitidas).toEqual(['desfazer']);
    expect(await pendentes()).toEqual([]);
    const antes = await intocado();

    const desfeita = await desfazerOk(cena, criada.id);
    expect(desfeita).toEqual({ ...criada, status: 'desfeita', versao: 2, acoesPermitidas: [] });
    expect(await intocado()).toEqual(antes);
    expect(await situacaoDe(criada.id)).toEqual({ status: 'desfeita', itens: 2, ativos: 0 });
    expect(await pendentes()).toEqual([linha]);

    const outra = await conciliarOk(cena, { linhas: [linha], movs: [pago] });
    expect(outra.id).not.toBe(criada.id);
  });

  it('N:N, líquida e com a tarifa da diferença: todos os itens, e o total com sinal', async () => {
    const casos = [
      { doExtrato: [-15_000n, -25_000n], doLivro: [-10_000n, -30_000n], total: '-400.00' },
      { doExtrato: [9_710n], doLivro: [10_000n, -290n], total: '97.10' },
      { doExtrato: [-101_290n], doLivro: [-100_000n, -1_290n], total: '-1012.90' },
    ];
    for (const { doExtrato, doLivro, total } of casos) {
      const lados = { linhas: await linhas(cena, ...doExtrato), movs: await avulsas(cena, ...doLivro) };
      const { id } = await conciliarOk(cena, lados);
      const antes = await intocado();
      const desfeita = await desfazerOk(cena, id);
      expect(desfeita).toMatchObject({ status: 'desfeita', total });
      expect([...desfeita.linhaIds].sort()).toEqual([...lados.linhas].sort());
      expect([...desfeita.movimentacaoIds].sort()).toEqual([...lados.movs].sort());
      expect(await intocado()).toEqual(antes);
    }
  });

  it('desfeita uma do lote aceito, as outras continuam; todas oferecem desfazer', async () => {
    const [uma, outra] = aceitasDe(await aceitar(cena, await novosPares(cena, -1_100n, -2_200n)));
    expect([uma?.acoesPermitidas, outra?.acoesPermitidas]).toEqual([['desfazer'], ['desfazer']]);
    await desfazerOk(cena, uma?.id ?? '');
    expect(await situacaoDe(outra?.id ?? '')).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
    expect(await pendentes()).toEqual(uma?.linhaIds);
  });
});

it('RN-17 e RN-18: grava quem, quando e a justificativa aparada, com uma auditoria', async () => {
  const { id } = await parOk();
  const corpo = { justificativa: `  ${JUSTIFICATIVA_DE_DESFAZER}\u200b ` };
  desfeitaDe(await pedirDesfazer(cena, id, { corpo }));
  const { rows } = await dono.query(
    `select desfeita_por, justificativa_desfazer, desfeita_em is not null as datada
       from conciliacoes where id = $1`,
    [id],
  );
  const gravado = { desfeita_por: cena.usuarioId, justificativa_desfazer: JUSTIFICATIVA_DE_DESFAZER };
  expect(rows).toEqual([{ ...gravado, datada: true }]);
  const [, ...depoisDeConciliar] = await auditoriasDaConciliacao(cena.empresa);
  expect(depoisDeConciliar).toEqual([
    {
      acao: 'conciliacao.desfazer',
      id,
      usuario: cena.usuarioId,
      antes: { status: 'ativa', versao: 1 },
      depois: {
        ...gravado,
        status: 'desfeita',
        versao: 2,
        origem: 'painel',
        justificativa: JUSTIFICATIVA_DE_DESFAZER,
      },
    },
  ]);
});

it('RN-17: justificativa ausente, vazia ou curta, 422; campo a mais ou 501 caracteres, 400', async () => {
  const { id } = await parOk();
  const casos: readonly (readonly [object, number, string])[] = [
    [{}, 422, 'justificativa_obrigatoria'],
    [{ justificativa: '' }, 422, 'justificativa_obrigatoria'],
    [{ justificativa: '  curta    ' }, 422, 'justificativa_obrigatoria'],
    [{ justificativa: 'x'.repeat(501) }, 400, 'validacao'],
    [{ justificativa: JUSTIFICATIVA_DE_DESFAZER, versao: 1 }, 400, 'validacao'],
  ];
  for (const [corpo, status, codigo] of casos) {
    const recusa = await recusadoSemGravar(cena, async () => pedirDesfazer(cena, id, { corpo }));
    expect(recusa).toMatchObject({ status, codigo });
  }
});

it('repetida: com a mesma chave, a mesma resposta; com outra, 409 transicao_invalida, antes da justificativa', async () => {
  const { id } = await parOk();
  const chave = novaChave('desfazer');
  const primeira = desfeitaDe(await pedirDesfazer(cena, id, { chave }));
  expect(desfeitaDe(await pedirDesfazer(cena, id, { chave }))).toEqual(primeira);
  expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(2);
  const corpo = { justificativa: 'Outra justificativa' };
  expect(resumo(await pedirDesfazer(cena, id, { chave, corpo }))).toBe('409 idempotencia_conflito');
  for (const outro of [corpo, {}]) {
    const recusa = await recusadoSemGravar(cena, async () => pedirDesfazer(cena, id, { corpo: outro }));
    expect(recusa).toMatchObject({ status: 409, codigo: 'transicao_invalida' });
  }
});

it('D102: em conta inativa desfaz; conciliar de novo, não', async () => {
  const { id, linhaIds, movimentacaoIds } = await parOk();
  await dono.query('update contas_financeiras set ativo = false where id = $1', [cena.contaId]);
  expect(await desfazerOk(cena, id)).toMatchObject({ status: 'desfeita' });
  expect(await recusada(cena, { linhas: linhaIds, movs: movimentacaoIds })).toMatchObject({
    codigo: 'conta_inativa',
  });
});

describe('quem pode', () => {
  it('RN-01: a de outra empresa é 404 como a que não existe, com e sem o RLS', async () => {
    const vizinha = await novaCenaDeConciliacao(app);
    const doVizinho = { linhas: await linhas(vizinha, -700n), movs: [await avulsa(vizinha, -700n)] };
    const { id } = await conciliarOk(vizinha, doVizinho);
    const semRls = novaAppSemRls();
    for (const alvo of [cena, { ...cena, app: semRls.app }]) {
      for (const alheia of [id, randomUUID()]) {
        const recusa = await recusadoSemGravar(vizinha, async () => pedirDesfazer(alvo, alheia));
        expect(recusa).toMatchObject({ status: 404, codigo: 'nao_encontrado' });
      }
    }
    await semRls.banco.encerrar();
  });

  it('RN-06: basta conciliacao.desfazer; sem ela, 403, e a ação não aparece em nenhuma das criações', async () => {
    const semDesfazer = await sessaoDe({ papel: 'financeiro', negadas: ['conciliacao.desfazer'] });
    const opcoes = { sessao: semDesfazer };
    const [linha = '', daTarifa = ''] = await linhas(cena, -800n, -900n);
    const lados = { linhas: [linha], movs: [await avulsa(cena, -800n)] };
    const conciliada = conciliadaDe(await conciliar(cena, lados, opcoes));
    const { conciliacao } = criadaDe(await criarPelaLinha(cena, daTarifa, opcoes));
    const [aceita] = aceitasDe(await aceitar(cena, await novosPares(cena, -1_000n), opcoes));
    for (const criada of [conciliada, conciliacao, aceita]) expect(criada?.acoesPermitidas).toEqual([]);

    const recusa = await recusadoSemGravar(cena, async () => pedirDesfazer(cena, conciliada.id, opcoes));
    expect(recusa).toMatchObject({ status: 403, codigo: 'sem_permissao' });
    const soDesfazer = await sessaoDe({ papel: 'financeiro', negadas: ['conciliacao.operar'] });
    desfeitaDe(await pedirDesfazer(cena, conciliada.id, { sessao: soDesfazer }));
  });

  it('sem o módulo bancario, 403 modulo_inativo', async () => {
    const { id } = await parOk();
    await dono.query('delete from assinaturas_plataforma where id = $1', [cena.assinaturaId]);
    const recusa = await recusadoSemGravar(cena, async () => pedirDesfazer(cena, id));
    expect(recusa).toMatchObject({ status: 403, codigo: 'modulo_inativo' });
  });

  it.each(perdasDeAcesso('conciliacao.desfazer'))(
    '%s enquanto espera a conta → 403',
    async (_caso, perda, esperado) => {
      const { id } = await parOk();
      const trava = 'select 1 from contas_financeiras where id = $1 for update';
      const resposta = await comPausa([[trava, [cena.contaId]]], async ({ pid, soltar }) => {
        const pedido = pedirDesfazer(cena, id);
        await quemEspera(pid);
        await perda(cena.empresa);
        await soltar();
        return pedido;
      });
      expect(resumo(resposta)).toBe(esperado);
      expect(await situacaoDe(id)).toEqual({ status: 'ativa', itens: 2, ativos: 2 });
      expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(1);
    },
  );
});

describe('o lançamento criado pela linha continua no livro (D106)', () => {
  it.each(['tarifa', 'ajuste'])(
    '%s: a linha não aceita outro e a importação não se desfaz; estornado, os dois passam',
    async (tipo) => {
      const [linha = ''] = await linhas(cena, -1_290n);
      const corpo = tipo === 'ajuste' ? ajustePelaLinha(cena) : {};
      const { movimentacao, conciliacao } = await criarOk(cena, linha, corpo);
      expect(conciliacao.acoesPermitidas).toEqual(['desfazer']);
      const antes = await intocado();
      await desfazerOk(cena, conciliacao.id);
      expect(await intocado()).toEqual(antes);

      expect(await criacaoRecusada(cena, linha)).toEqual({
        status: 409,
        codigo: 'linha_ja_lancada',
        detalhes: { linhaId: linha, movimentacaoId: movimentacao.id },
      });
      expect(await recusadoSemGravar(cena, async () => desfazerImportacao(cena, linha))).toEqual({
        status: 422,
        codigo: 'importacao_com_lancamento',
        detalhes: { quantidade: 1, movimentacaoIds: [movimentacao.id] },
      });

      await estornarOk(cena, movimentacao.id);
      const nova = await criarOk(cena, linha);
      await desfazerOk(cena, nova.conciliacao.id);
      await estornarOk(cena, nova.movimentacao.id);
      expect(resumo(await desfazerImportacao(cena, linha))).toBe('200');
    },
  );
});
