// S7.7c · POST /conciliacao/sugestoes/aceitar pela rota: o que aceita, o que recusa e o que muda durante a espera
// pela conta. Dinheiro em centavos.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { perdasDeAcesso } from '../../auth/__tests__/perdas-de-acesso.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { estornarOk, pedirEstorno } from '../../baixas/__tests__/apoio-do-estorno.js';
import { comPausa, emOrdem, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ativasNa,
  auditoriasDaConciliacao,
  avulsa,
  conciliar,
  desfazerImportacao,
  linhas,
  recusadoSemGravar,
  resumo,
  retratoDa,
} from './apoio-da-conciliacao.js';
import {
  type Cena,
  conciliarPar,
  noExtrato,
  novaCenaDeConciliacao,
  novaParcela,
  pagamento,
  pagina,
} from './apoio-das-sugestoes.js';
import { aceitar, aceitasDe, aceiteRecusado, altasDe, novosPares, pedirAceite } from './apoio-do-aceite.js';
import { novaAppSemRls } from './app-sem-rls.js';

const app = novaApp();
const semRls = novaAppSemRls();
let cena: Cena;

afterAll(async () => {
  await semRls.banco.encerrar();
  await encerrarTudo();
  await encerrarPools();
});

describe('aceita', () => {
  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
  });

  it('as altas do GET: uma conciliação e uma auditoria por par, na ordem do corpo; o resto não muda', async () => {
    const [saiu = '', entrou = '', sobra = ''] = await linhas(cena, -100_000n, 5_000n, -777n);
    const [pago, rendeu] = [await pagamento(cena, 100_000n), await avulsa(cena, 5_000n)];
    const pares = [
      { linhaId: entrou, movimentacaoId: rendeu },
      { linhaId: saiu, movimentacaoId: pago },
    ];
    const daPagina = altasDe((await pagina(cena)).dados);
    expect(new Set(daPagina.map(({ linhaId }) => linhaId))).toEqual(new Set([entrou, saiu]));

    const antes = await retratoDa(cena);
    const criadas = aceitasDe(await aceitar(cena, pares));
    expect(criadas).toEqual(
      pares.map(({ linhaId, movimentacaoId }, i) => ({
        id: criadas[i]?.id,
        contaId: cena.contaId,
        status: 'ativa',
        versao: 1,
        linhaIds: [linhaId],
        movimentacaoIds: [movimentacaoId],
        total: ['50.00', '-1000.00'][i],
        acoesPermitidas: ['desfazer'],
      })),
    );
    const { empresa } = await retratoDa(cena);
    expect(empresa).toEqual({ ...antes.empresa, auditorias: Number(antes.empresa.auditorias) + 2 });
    const valores = [
      { entradas: '50.00', saidas: '0.00' },
      { entradas: '0.00', saidas: '1000.00' },
    ];
    // Gravadas no mesmo milissegundo, o id não diz a ordem.
    const auditadas = await auditoriasDaConciliacao(cena.empresa);
    expect(auditadas).toHaveLength(2);
    expect(new Set(auditadas)).toEqual(
      new Set(
        criadas.map(({ id, contaId, linhaIds, movimentacaoIds, total }, i) => ({
          acao: 'conciliacao.conciliar',
          id,
          usuario: cena.usuarioId,
          antes: null,
          depois: {
            contaId,
            linhaIds,
            movimentacaoIds,
            total,
            extrato: valores[i],
            livro: valores[i],
            aceiteEmLote: true,
          },
        })),
      ),
    );
    expect((await pagina(cena)).dados.map(({ linha }) => linha.id)).toEqual([sobra]);
  });

  it('RN-18: a mesma chave devolve a mesma resposta; com outro corpo, 409', async () => {
    const [um, outro] = await novosPares(cena, -310n, -320n);
    if (um === undefined || outro === undefined) throw new Error('faltou par');
    const antes = await ativasNa(cena.empresa);
    const chave = novaChave('aceite');
    const primeira = aceitasDe(await aceitar(cena, [um], { chave }));
    expect(aceitasDe(await aceitar(cena, [um], { chave }))).toEqual(primeira);
    expect(await ativasNa(cena.empresa)).toBe(antes + 1);
    expect(resumo(await aceitar(cena, [outro], { chave }))).toBe('409 idempotencia_conflito');
  });
});

describe('422 sugestao_mudou', () => {
  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
  });

  it('RN-19: tudo ou nada, com todos os que não são alta, na ordem do corpo', async () => {
    const [bom] = await novosPares(cena, -1_000n);
    if (bom === undefined) throw new Error('faltou par');
    const linha = async (centavos: bigint): Promise<string> => (await linhas(cena, centavos))[0] ?? '';
    const empate = { linhaId: await linha(-1_100n), movimentacaoId: await avulsa(cena, -1_100n) };
    await avulsa(cena, -1_100n);
    const { parcelas } = await novaParcela(cena, { tipo: 'pagar', centavos: 1_200n, dia: 10 });
    const estornada = await avulsa(cena, -1_300n);
    await estornarOk(cena, estornada);
    const conciliada = { linhaId: await linha(-1_400n), movimentacaoId: await avulsa(cena, -1_400n) };
    await conciliarPar(cena, conciliada.linhaId, conciliada.movimentacaoId);
    const anulada = { linhaId: await linha(-1_500n), movimentacaoId: await avulsa(cena, -1_500n) };
    expect((await desfazerImportacao(cena, anulada.linhaId)).status).toBe(200);
    const mudaram = [
      empate,
      { linhaId: await linha(-1_200n), movimentacaoId: parcelas[0] ?? '' },
      { linhaId: await linha(-1_300n), movimentacaoId: estornada },
      conciliada,
      anulada,
      { linhaId: await linha(-1_600n), movimentacaoId: await avulsa(cena, -1_601n) },
      { linhaId: await linha(-1_700n), movimentacaoId: randomUUID() },
      { linhaId: randomUUID(), movimentacaoId: await avulsa(cena, -1_800n) },
    ];
    const corpo = [...mudaram.slice(0, 3), bom, ...mudaram.slice(3)];
    expect(await aceiteRecusado(cena, corpo)).toEqual({
      status: 422,
      codigo: 'sugestao_mudou',
      detalhes: { pares: mudaram },
    });
    aceitasDe(await aceitar(cena, [bom]));
  });

  it('RN-01: linha e movimentação de outra empresa ou de outra conta não são alta, também sem o RLS', async () => {
    const [bom] = await novosPares(cena, -2_000n);
    if (bom === undefined) throw new Error('faltou par');
    const vizinha = await novaCenaDeConciliacao(app);
    const [daVizinha] = await novosPares(vizinha, -2_100n);
    if (daVizinha === undefined) throw new Error('faltou par');
    const [emOutraConta = ''] = await noExtrato(cena, [{ centavos: -2_000n }], cena.outraContaId);
    for (const alvo of [cena, { ...cena, app: semRls.app }]) {
      for (const par of [daVizinha, { ...bom, linhaId: emOutraConta }]) {
        expect(await aceiteRecusado(alvo, [par])).toEqual({
          status: 422,
          codigo: 'sugestao_mudou',
          detalhes: { pares: [par] },
        });
      }
    }
  });
});

describe('a conta e quem pode', () => {
  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
  });

  it('403 sem uma das permissões do GET', async () => {
    const pares = await novosPares(cena, -100n);
    for (const negada of ['conciliacao.operar', 'titulos.ver', 'cadastros.ver'] as const) {
      const usuario = await criarUsuario();
      await vincular(cena.empresa, usuario.id, { papel: 'financeiro', negadas: [negada] });
      const sessao = await entrar(app, usuario.email);
      expect(await aceiteRecusado(cena, pares, { sessao })).toMatchObject({
        status: 403,
        codigo: 'sem_permissao',
      });
    }
  });

  it('404 conta inexistente ou de outra empresa; 422 inativa; 400 corpo errado; 403 sem o módulo', async () => {
    const pares = await novosPares(cena, -200n);
    const vizinha = await novaCenaDeConciliacao(app);
    const recusar = async (corpo: object): Promise<unknown> =>
      recusadoSemGravar(cena, async () => pedirAceite(cena, { pares, ...corpo }));
    for (const contaId of [randomUUID(), vizinha.contaId]) {
      expect(await recusar({ contaId })).toMatchObject({ status: 404, codigo: 'nao_encontrado' });
    }
    expect(await recusar({ pares: [...pares, ...pares] })).toMatchObject({
      status: 400,
      codigo: 'validacao',
    });
    await dono.query('update contas_financeiras set ativo = false where id = $1', [cena.contaId]);
    expect(await recusar({})).toEqual({
      status: 422,
      codigo: 'conta_inativa',
      detalhes: { contaId: cena.contaId },
    });
    await dono.query('delete from assinaturas_plataforma where id = $1', [cena.assinaturaId]);
    expect(await recusar({})).toMatchObject({ status: 403, codigo: 'modulo_inativo' });
  });
});

describe('o que muda entre o cálculo e a gravação', () => {
  beforeEach(async () => {
    cena = await novaCenaDeConciliacao(app);
  });

  it('dois dos três foram conciliados: 409 com as duas linhas, e o terceiro não é gravado', async () => {
    const pares = await novosPares(cena, -100n, -200n, -300n);
    const linhaIds = pares.slice(1).map(({ linhaId }) => linhaId);
    const movs = pares.slice(1).map(({ movimentacaoId }) => movimentacaoId);
    const [conciliou, aceitou] = await emOrdem(
      travaDaConta(cena.contaId),
      async () => conciliar(cena, { linhas: linhaIds, movs }),
      async () => aceitar(cena, pares),
    );
    expect([conciliou, aceitou].map(resumo)).toEqual(['201', '409 linha_ja_conciliada']);
    expect(erroDe(aceitou).detalhes).toEqual({ linhaIds });
    expect(await ativasNa(cena.empresa)).toBe(1);
  });

  it('dois lotes com um par em comum: o segundo não grava nada', async () => {
    const [um, comum, outro] = await novosPares(cena, -100n, -200n, -300n);
    if (um === undefined || comum === undefined || outro === undefined) throw new Error('faltou par');
    const respostas = await emOrdem(
      travaDaConta(cena.contaId),
      async () => aceitar(cena, [um, comum]),
      async () => aceitar(cena, [comum, outro]),
    );
    expect(respostas.map(resumo)).toEqual(['201', '409 linha_ja_conciliada']);
    expect(erroDe(respostas[1]).detalhes).toEqual({ linhaIds: [comum.linhaId] });
    expect(await ativasNa(cena.empresa)).toBe(2);
    expect(await auditoriasDaConciliacao(cena.empresa)).toHaveLength(2);
  });

  it('estornada antes: 422 sugestao_mudou; aceita antes: o estorno é que não passa', async () => {
    const [par, ...outros] = await novosPares(cena, -100n, -200n);
    if (par === undefined) throw new Error('faltou par');
    const estornar = async (id: string): ReturnType<typeof pedirEstorno> => pedirEstorno(cena, { id });
    const [, aceitou] = await emOrdem(
      travaDaConta(cena.contaId),
      async () => estornar(par.movimentacaoId),
      async () => aceitar(cena, [...outros, par]),
    );
    expect(resumo(aceitou)).toBe('422 sugestao_mudou');
    expect(erroDe(aceitou).detalhes).toEqual({ pares: [par] });
    expect(await ativasNa(cena.empresa)).toBe(0);
    const respostas = await emOrdem(
      travaDaConta(cena.contaId),
      async () => aceitar(cena, outros),
      async () => estornar(outros[0]?.movimentacaoId ?? ''),
    );
    expect(respostas.map(resumo)).toEqual(['201', '422 movimentacao_conciliada']);
  });

  it('a importação das linhas é desfeita: 422 extrato_linha_anulada com todas', async () => {
    const pares = await novosPares(cena, -100n, -200n);
    const linhaIds = pares.map(({ linhaId }) => linhaId);
    const [desfez, aceitou] = await emOrdem(
      travaDaConta(cena.contaId),
      async () => desfazerImportacao(cena, linhaIds[0] ?? ''),
      async () => aceitar(cena, pares),
    );
    expect([desfez, aceitou].map(resumo)).toEqual(['200', '422 extrato_linha_anulada']);
    expect(erroDe(aceitou).detalhes).toEqual({ linhaIds });
  });

  const perdas = [
    ...perdasDeAcesso('conciliacao.operar'),
    ...perdasDeAcesso('titulos.ver').slice(1, 2),
    ...perdasDeAcesso('cadastros.ver').slice(1, 2),
  ];
  it.each(perdas)('%s perdido na espera → 403, sem gravar', async (_caso, perda, esperado) => {
    const pares = await novosPares(cena, -100n);
    const antes = await retratoDa(cena);
    const resposta = await comPausa([travaDaConta(cena.contaId)], async ({ pid, soltar }) => {
      const pedido = aceitar(cena, pares);
      await quemEspera(pid);
      await perda(cena.empresa);
      await soltar();
      return pedido;
    });
    expect(resumo(resposta)).toBe(esperado);
    expect(await retratoDa(cena)).toEqual(antes);
  });
});
