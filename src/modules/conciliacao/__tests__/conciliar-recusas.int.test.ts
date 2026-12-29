// S7.7a · o que POST /conciliacao recusa, sempre sem gravar nem auditar (cenários 6, 9, 20 a 27, 29 e 30 das
// regras), e a ordem das recusas.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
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
import { vencerReserva } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import {
  ativasNa,
  auditoriasDaConciliacao,
  avulsa,
  conciliadaDe,
  conciliar,
  conciliarOk,
  desfazerImportacao,
  linhas,
  pedirConciliacao,
  recusada,
  recusadoSemGravar,
  resumo,
} from './apoio-da-conciliacao.js';
import { type Cena, novaCenaDeConciliacao, novaParcela } from './apoio-das-sugestoes.js';
import { novaAppSemRls } from './app-sem-rls.js';

const app = novaApp();
let cena: Cena;

const linha = async (centavos: bigint, daCena = cena): Promise<string> => {
  const [id = ''] = await linhas(daCena, centavos);
  return id;
};

beforeAll(async () => {
  cena = await novaCenaDeConciliacao(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('RN-20: soma diferente', () => {
  it.each([
    ['6: um centavo', [-100_000n, -99_999n], ['-1000.00', '-999.99', '-0.01']],
    ['9: sinal trocado', [5_000n, -5_000n], ['50.00', '-50.00', '100.00']],
  ])('%s', async (_caso, [doExtrato = 0n, doLivro = 0n], esperado) => {
    const [totalDoExtrato, totalDoLivro, diferenca] = esperado;
    const lados = { linhas: [await linha(doExtrato)], movs: [await avulsa(cena, doLivro)] };
    expect(await recusada(cena, lados)).toEqual({
      status: 422,
      codigo: 'conciliacao_soma_diferente',
      detalhes: { totalDoExtrato, totalDoLivro, diferenca },
    });
  });
});

describe('o pedido', () => {
  it('20 e 21: 400 validacao com lista vazia, 501, repetido ou campo a mais', async () => {
    const { contaId } = cena;
    const [linhaIds, movimentacaoIds] = [[await linha(-100n)], [await avulsa(cena, -100n)]];
    const certo = { contaId, linhaIds, movimentacaoIds };
    const [id = ''] = linhaIds;
    const muitos = Array.from({ length: 501 }, () => randomUUID());
    const errados = [
      { linhaIds: [] },
      { movimentacaoIds: muitos },
      { linhaIds: [id, id.toUpperCase()] },
      { justificativa: 'Conferido com o banco' },
      { parcelaIds: [randomUUID()] },
    ];
    for (const errado of errados) {
      const recusa = await recusadoSemGravar(cena, async () =>
        pedirConciliacao(cena, { ...certo, ...errado }),
      );
      expect([recusa.status, recusa.codigo], JSON.stringify(Object.keys(errado))).toEqual([400, 'validacao']);
    }
  });

  it('id em maiúsculas é o mesmo id', async () => {
    const [linhaId, mov] = [await linha(-110n), await avulsa(cena, -110n)];
    const criada = await conciliarOk(cena, { linhas: [linhaId.toUpperCase()], movs: [mov.toUpperCase()] });
    expect([criada.linhaIds, criada.movimentacaoIds]).toEqual([[linhaId], [mov]]);
  });
});

describe('o que não existe para esta conta', () => {
  it('22: id de parcela não é movimentação', async () => {
    const { parcelas } = await novaParcela(cena, { tipo: 'pagar', centavos: 200n, dia: 10 });
    expect(await recusada(cena, { linhas: [await linha(-200n)], movs: parcelas })).toEqual({
      status: 422,
      codigo: 'movimentacao_inexistente',
      detalhes: { movimentacaoIds: parcelas },
    });
  });

  it('23: RN-01, conta, linha e movimentação de outra empresa respondem como as que não existem', async () => {
    const vizinha = await novaCenaDeConciliacao(app);
    const daVizinha = { linha: await linha(-300n, vizinha), mov: await avulsa(vizinha, -300n) };
    const minhas = { linha: await linha(-300n), mov: await avulsa(cena, -300n) };
    const semRls = novaAppSemRls();
    // Sem o RLS, só os filtros das consultas separam as empresas.
    for (const alvo of [cena, { ...cena, app: semRls.app }]) {
      for (const [linhaId, mov, contaId] of [
        [daVizinha.linha, daVizinha.mov, vizinha.contaId],
        [randomUUID(), randomUUID(), randomUUID()],
      ] as const) {
        expect(await recusada(alvo, { linhas: [minhas.linha], movs: [minhas.mov], contaId })).toEqual({
          status: 422,
          codigo: 'conta_inexistente',
          detalhes: { contaId },
        });
        expect(await recusada(alvo, { linhas: [minhas.linha, linhaId], movs: [minhas.mov] })).toEqual({
          status: 422,
          codigo: 'extrato_linha_inexistente',
          detalhes: { linhaIds: [linhaId] },
        });
        expect(await recusada(alvo, { linhas: [minhas.linha], movs: [mov, minhas.mov] })).toEqual({
          status: 422,
          codigo: 'movimentacao_inexistente',
          detalhes: { movimentacaoIds: [mov] },
        });
      }
    }
    await semRls.banco.encerrar();
  });

  it('24: linha de importação desfeita', async () => {
    const [linhaId, mov] = [await linha(-400n), await avulsa(cena, -400n)];
    expect(resumo(await desfazerImportacao(cena, linhaId))).toBe('200');
    expect(await recusada(cena, { linhas: [linhaId], movs: [mov] })).toEqual({
      status: 422,
      codigo: 'extrato_linha_anulada',
      detalhes: { linhaIds: [linhaId] },
    });
  });
});

describe('outra cena', () => {
  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
  });

  it('26 e 27: a linha ou a movimentação já conciliada, com o outro lado livre', async () => {
    const [linhaId, mov] = [await linha(-500n), await avulsa(cena, -500n)];
    await conciliarOk(cena, { linhas: [linhaId], movs: [mov] });
    const [livre, movLivre] = [await linha(-500n), await avulsa(cena, -500n)];
    expect(await recusada(cena, { linhas: [linhaId], movs: [movLivre] })).toEqual({
      status: 409,
      codigo: 'linha_ja_conciliada',
      detalhes: { linhaIds: [linhaId] },
    });
    expect(await recusada(cena, { linhas: [livre], movs: [mov] })).toEqual({
      status: 409,
      codigo: 'movimentacao_ja_conciliada',
      detalhes: { movimentacaoIds: [mov] },
    });
  });

  it('a ordem: inexistente, anulada, movimentação inexistente, linha e movimentação conciliadas, soma', async () => {
    const [usada, movUsada] = [await linha(-600n), await avulsa(cena, -600n)];
    await conciliarOk(cena, { linhas: [usada], movs: [movUsada] });
    const anulada = await linha(-601n);
    expect(resumo(await desfazerImportacao(cena, anulada))).toBe('200');
    const [livre, movLivre] = [await linha(-602n), await avulsa(cena, -603n)];
    const casos = [
      [[randomUUID(), anulada, usada], [randomUUID()], '422 extrato_linha_inexistente'],
      [[anulada, usada], [randomUUID()], '422 extrato_linha_anulada'],
      [[usada], [randomUUID(), movUsada], '422 movimentacao_inexistente'],
      [[usada, livre], [movUsada], '409 linha_ja_conciliada'],
      [[livre], [movUsada, movLivre], '409 movimentacao_ja_conciliada'],
      [[livre], [movLivre], '422 conciliacao_soma_diferente'],
    ] as const;
    for (const [doExtrato, movs, esperado] of casos) {
      expect(resumo(await conciliar(cena, { linhas: doExtrato, movs }))).toBe(esperado);
    }
  });

  it('30: a mesma chave devolve a mesma resposta; com outro corpo, 409', async () => {
    const lados = { linhas: [await linha(-700n)], movs: [await avulsa(cena, -700n)] };
    const antes = await ativasNa(cena.empresa);
    const auditadas = (await auditoriasDaConciliacao(cena.empresa)).length;
    const chave = novaChave('conciliacao');
    const primeira = conciliadaDe(await conciliar(cena, lados, { chave }));
    expect(conciliadaDe(await conciliar(cena, lados, { chave }))).toEqual(primeira);
    expect(await ativasNa(cena.empresa)).toBe(antes + 1);
    expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(auditadas + 1);
    const outro = { ...lados, linhas: [await linha(-700n)] };
    expect(resumo(await conciliar(cena, outro, { chave }))).toBe('409 idempotencia_conflito');
    await vencerReserva(chave);
    expect(resumo(await conciliar(cena, lados, { chave }))).toBe('409 linha_ja_conciliada');
  });
});

describe('quem pode', () => {
  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
  });

  const sessaoDe = async (opcoes: OpcoesVinculo): Promise<SessaoWeb> => {
    const usuario = await criarUsuario();
    await vincular(cena.empresa, usuario.id, opcoes);
    return entrar(app, usuario.email);
  };

  it('29: basta conciliacao.operar; sem ela, 403, e sem conciliacao.desfazer, a ação não aparece', async () => {
    const lados = { linhas: [await linha(-800n)], movs: [await avulsa(cena, -800n)] };
    const semOperar = [
      await sessaoDe({ papel: 'operador' }),
      await sessaoDe({ papel: 'financeiro', negadas: ['conciliacao.operar'] }),
    ];
    for (const sessao of semOperar) {
      expect(await recusada(cena, lados, { sessao })).toMatchObject({ status: 403, codigo: 'sem_permissao' });
    }
    const sessao = await sessaoDe({
      papel: 'financeiro',
      negadas: ['titulos.ver', 'cadastros.ver', 'conciliacao.desfazer'],
    });
    expect(conciliadaDe(await conciliar(cena, lados, { sessao })).acoesPermitidas).toEqual([]);
  });

  it('25: D102, conta inativa', async () => {
    const { contaId } = cena;
    const lados = { linhas: [await linha(-900n)], movs: [await avulsa(cena, -900n)] };
    await dono.query('update contas_financeiras set ativo = false where id = $1', [contaId]);
    expect(await recusada(cena, lados)).toEqual({
      status: 422,
      codigo: 'conta_inativa',
      detalhes: { contaId },
    });
  });

  it('29: sem o módulo bancario, 403 modulo_inativo', async () => {
    const lados = { linhas: [randomUUID()], movs: [randomUUID()] };
    await dono.query('delete from assinaturas_plataforma where id = $1', [cena.assinaturaId]);
    expect(await recusada(cena, lados)).toMatchObject({ status: 403, codigo: 'modulo_inativo' });
  });
});
