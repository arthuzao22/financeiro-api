// S7.6 · GET /conciliacao/sugestoes pela rota (D100): os cenários 30 a 37 das regras, em centavos, quem entra e
// quem fica de fora, a paginação e quem pode ver.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { desfazendoConciliacao } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { desfazendo, naSessao } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import {
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  type OpcoesVinculo,
  type SessaoWeb,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { ajuste, lancarOk, transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import {
  type Cena,
  conciliarPar,
  DOCUMENTO,
  emDezembro,
  noExtrato,
  novaCenaDeConciliacao,
  novaParcela,
  pagamento,
  pagina,
  pedir,
  PESSOA,
  sugeridas,
  tudo,
} from './apoio-das-sugestoes.js';

const app = novaApp();
let cena: Cena;
const TEXTO: unknown = expect.any(String);

const linha = async (centavos: bigint, dia = 10, descricao = 'PIX'): Promise<string> => {
  const [id = ''] = await noExtrato(cena, [{ centavos, dia, descricao }]);
  return id;
};
const tarifa = async (valor: string, dia = 10): Promise<string> =>
  (await lancarOk(cena, { contaId: cena.contaId, valor, dataEfetiva: emDezembro(dia) })).id;

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Direto no banco, sem gatilhos: estados que a rota não alcança com a parcela aberta. */
async function trocarStatus(tituloId: string, status: string): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(
      `update titulos set status = $2, cancelado_motivo = case when $2 = 'cancelado' then 'Engano' end
        where id = $1`,
      [tituloId, status],
    );
  });
}

/** Cada teste usa um valor só dele: não disputa com os outros. */
describe('o que é sugerido', () => {
  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
  });

  it('30: -100000 no mesmo dia, com o nome: 100, alta, e só os dados combinados', async () => {
    const id = await pagamento(cena, 100_000n);
    const linhaId = await linha(-100_000n, 10, 'PIX PADARIA DO BAIRRO AZUL');
    const { dados } = await pagina(cena);
    expect(dados.find((item) => item.linha.id === linhaId)).toEqual({
      linha: { id: linhaId, data: '2026-12-10', valor: '-1000.00', descricao: 'PIX PADARIA DO BAIRRO AZUL' },
      candidatasDemais: false,
      sugestoes: [
        {
          tipo: 'movimentacao',
          id,
          pontos: 100,
          confianca: 'alta',
          motivos: { valor: 50, data: 30, texto: 20 },
          movimentacao: {
            dataEfetiva: '2026-12-10',
            tipo: 'pagamento',
            sentido: 'saida',
            valor: '1000.00',
            descricao: TEXTO,
            estornada: false,
            pessoa: { id: cena.pessoaId, nome: PESSOA },
          },
          parcela: null,
        },
      ],
    });
    expect(JSON.stringify(dados)).not.toContain(DOCUMENTO);
  });

  it('30: o CNPJ na descrição vale como o nome', async () => {
    const id = await pagamento(cena, 100_100n);
    expect(await sugeridas(cena, await linha(-100_100n, 10, `PIX ${DOCUMENTO}`))).toEqual([
      [id, 100, 'alta'],
    ]);
  });

  it('31: sem texto, de 0 a 4 dias, para antes e para depois', async () => {
    const casos = [
      [0, 80, 'alta'],
      [1, 72, 'media'],
      [2, 65, 'media'],
      [3, 57, 'media'],
    ] as const;
    for (const [dias, pontos, confianca] of casos) {
      for (const dia of new Set([10 - dias, 10 + dias])) {
        const centavos = BigInt(200_000 + dia);
        const id = await pagamento(cena, centavos, dia);
        expect(await sugeridas(cena, await linha(-centavos)), String(dia)).toEqual([[id, pontos, confianca]]);
      }
    }
    await pagamento(cena, 200_100n, 6);
    await pagamento(cena, 200_100n, 14);
    expect(await sugeridas(cena, await linha(-200_100n))).toEqual([]);
  });

  it('32 (RN-20): um centavo ou o lado diferente não é sugerido', async () => {
    await pagamento(cena, 299_999n);
    await pagamento(cena, 300_000n);
    const [umCentavo = '', outroLado = ''] = await noExtrato(cena, [
      { centavos: -299_998n },
      { centavos: 300_000n },
    ]);
    expect(await sugeridas(cena, umCentavo)).toEqual([]);
    expect(await sugeridas(cena, outroLado)).toEqual([]);
  });

  it('33: duas de -10000 no mesmo dia: 80 e 80, nenhuma alta', async () => {
    const ids = [await pagamento(cena, 10_000n), await pagamento(cena, 10_000n)].sort();
    expect(await sugeridas(cena, await linha(-10_000n))).toEqual(ids.map((id) => [id, 80, 'media']));
  });

  it('33: duas linhas disputando a mesma movimentação: nenhuma alta, nem com a outra noutra página', async () => {
    const id = await pagamento(cena, 11_000n);
    const [uma = ''] = await noExtrato(cena, [
      { centavos: -11_000n, dia: 10 },
      { centavos: -11_000n, dia: 13 },
    ]);
    expect(await sugeridas(cena, uma)).toEqual([[id, 80, 'media']]);
    const { itens } = await tudo(cena, 1);
    const sozinha = itens.find((item) => item.linha.id === uma);
    expect(sozinha?.sugestoes.map(({ confianca }) => confianca)).toEqual(['media']);
  });

  it('34 (P-62): transferência na sexta, crédito de +500000 na segunda', async () => {
    const { contaId, outraContaId } = cena;
    const corpo = { contaOrigemId: outraContaId, contaDestinoId: contaId, valor: '5000.00' };
    const { saida, entrada } = await transferirOk(cena, { ...corpo, dataEfetiva: emDezembro(11) });
    expect(await sugeridas(cena, await linha(500_000n, 14))).toEqual([[entrada.id, 57, 'media']]);
    const [debito = ''] = await noExtrato(cena, [{ centavos: -500_000n, dia: 11 }], outraContaId);
    expect(await sugeridas({ ...cena, contaId: outraContaId }, debito)).toEqual([[saida.id, 80, 'alta']]);
  });

  it('35 (D83 k): paga, estornada e paga de novo: a válida é alta; a estornada, abaixo', async () => {
    const original = await pagamento(cena, 120_000n);
    const { estorno } = await estornarOk(cena, original, { dataEfetiva: emDezembro(10) });
    const valida = await pagamento(cena, 120_000n);
    const [saida = '', entrada = ''] = await noExtrato(cena, [
      { centavos: -120_000n },
      { centavos: 120_000n },
    ]);
    expect(await sugeridas(cena, saida)).toEqual([
      [valida, 80, 'alta'],
      [original, 80, 'media'],
    ]);
    expect(await sugeridas(cena, entrada)).toEqual([[estorno.id, 80, 'media']]);
  });

  it('36: +100000 e parcela a receber que vence em 2 dias: 65, media', async () => {
    const titulo = await novaParcela(cena, { tipo: 'receber', centavos: 100_000n, dia: 12 });
    const linhaId = await linha(100_000n);
    const { dados } = await pagina(cena);
    const [sugestao] = dados.find((item) => item.linha.id === linhaId)?.sugestoes ?? [];
    expect(sugestao).toEqual({
      tipo: 'parcela',
      id: titulo.parcelas[0],
      pontos: 65,
      confianca: 'media',
      motivos: { valor: 50, data: 15, texto: 0 },
      movimentacao: null,
      parcela: {
        numero: 1,
        vencimento: '2026-12-12',
        dataProgramada: null,
        saldo: '1000.00',
        valorNaData: '1000.00',
        titulo: {
          id: titulo.tituloId,
          tipo: 'receber',
          descricao: TEXTO,
          documentoNumero: null,
        },
        pessoa: { id: cena.pessoaId, nome: PESSOA },
      },
    });
  });

  it('37: -30000 e movimentações de -10001 e -19999: sem sugestão por soma', async () => {
    await pagamento(cena, 10_001n);
    await pagamento(cena, 19_999n);
    expect(await sugeridas(cena, await linha(-30_000n))).toEqual([]);
  });

  it('24: parcela com multa e juros casa pelo valor do dia da linha e pelo saldo', async () => {
    // Vence na terça, 8: em 10/12, multa de 2% (800) e juros de 1% ao mês por 2 dias (27).
    const extras = { multaPct: '2', jurosMesPct: '1' };
    const { parcelas } = await novaParcela(cena, { tipo: 'pagar', centavos: 40_000n, dia: 8, extras });
    const linhas = [{ centavos: -40_827n }, { centavos: -40_000n }, { centavos: -40_826n }];
    const [comEncargos = '', saldo = '', umCentavo = ''] = await noExtrato(cena, linhas);
    expect(await sugeridas(cena, comEncargos)).toEqual([[parcelas[0], 65, 'media']]);
    expect(await sugeridas(cena, saldo)).toEqual([[parcelas[0], 65, 'media']]);
    expect(await sugeridas(cena, umCentavo)).toEqual([]);
  });

  it('24: parcela com desconto, e parcela agendada fora da janela do vencimento', async () => {
    const extras = { descontoValor: '10.00', descontoAte: emDezembro(10) };
    const comDesconto = await novaParcela(cena, { tipo: 'pagar', centavos: 50_000n, dia: 11, extras });
    expect(await sugeridas(cena, await linha(-49_000n))).toEqual([[comDesconto.parcelas[0], 72, 'media']]);
    const agenda = { dataProgramada: emDezembro(10) };
    const agendada = await novaParcela(cena, { tipo: 'pagar', centavos: 51_000n, dia: 28, extras: agenda });
    expect(await sugeridas(cena, await linha(-51_000n))).toEqual([[agendada.parcelas[0], 80, 'media']]);
  });

  it('a parcela vem depois da movimentação, mesmo com mais pontos', async () => {
    const id = await pagamento(cena, 52_000n, 13);
    const { parcelas } = await novaParcela(cena, { tipo: 'pagar', centavos: 52_000n, dia: 10 });
    expect(await sugeridas(cena, await linha(-52_000n))).toEqual([
      [id, 57, 'media'],
      [parcelas[0], 80, 'media'],
    ]);
  });
});

describe('quem fica de fora', () => {
  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
  });

  it('parcela paga em parte entra pelo saldo; paga inteira, sem aprovação ou cancelada, não', async () => {
    const titulo = await novaParcela(cena, { tipo: 'receber', centavos: 60_000n, dia: 10 });
    await pagarOk(cena, titulo, {
      contaId: cena.outraContaId,
      valorPago: '200.00',
      dataEfetiva: emDezembro(1),
    });
    const quitada = await novaParcela(cena, { tipo: 'receber', centavos: 61_000n, dia: 10 });
    const corpo = { contaId: cena.outraContaId, valorPago: '610.00', dataEfetiva: emDezembro(1) };
    await pagarOk(cena, quitada, corpo);
    const [saldo = '', inteira = '', paga = ''] = await noExtrato(cena, [
      { centavos: 40_000n },
      { centavos: 60_000n },
      { centavos: 61_000n },
    ]);
    expect(await sugeridas(cena, saldo)).toEqual([[titulo.parcelas[0], 80, 'media']]);
    expect(await sugeridas(cena, inteira)).toEqual([]);
    expect(await sugeridas(cena, paga)).toEqual([]);

    const aberta = await novaParcela(cena, { tipo: 'pagar', centavos: 62_000n, dia: 10 });
    const linhaId = await linha(-62_000n);
    expect(await sugeridas(cena, linhaId)).toHaveLength(1);
    for (const status of ['aguardando_aprovacao', 'rejeitado', 'cancelado', 'liquidado']) {
      await trocarStatus(aberta.tituloId, status);
      expect(await sugeridas(cena, linhaId), status).toEqual([]);
    }
    // Volta ao que era: outro arquivo no mesmo banco confere se todo título soma (`livro-e-parcelas.int.test.ts`).
    await trocarStatus(aberta.tituloId, 'aberto');
  });

  it('D91: o ajuste de saldo não é sugerido', async () => {
    const corpo = { contaId: cena.contaId, valor: '630.00', dataEfetiva: emDezembro(10) };
    await lancarOk(cena, ajuste(cena, corpo));
    expect(await sugeridas(cena, await linha(-63_000n))).toEqual([]);
  });

  it('D91: nem o estorno do ajuste, que também não tira a alta do pagamento real', async () => {
    const { contaId } = cena;
    const dataEfetiva = emDezembro(10);
    const corpo = { contaId, sentido: 'entrada', valor: '635.00', dataEfetiva };
    const { id } = await lancarOk(cena, ajuste(cena, corpo));
    await estornarOk(cena, id, { dataEfetiva });
    const pago = await pagamento(cena, 63_500n);
    expect(await sugeridas(cena, await linha(-63_500n))).toEqual([[pago, 80, 'alta']]);
  });

  it('a linha e a movimentação conciliadas saem; desfeita a conciliação, voltam (RN-19)', async () => {
    const movimentacao = await tarifa('640.00');
    const [uma = '', outra = ''] = await noExtrato(cena, [{ centavos: -64_000n }, { centavos: -64_000n }]);
    const conciliacao = await conciliarPar(cena, uma, movimentacao);
    const ids = async (): Promise<string[]> => (await tudo(cena, 200)).itens.map((item) => item.linha.id);
    expect(await ids()).not.toContain(uma);
    expect(await sugeridas(cena, outra)).toEqual([]);
    await naSessao(cena, desfazendoConciliacao(cena, conciliacao));
    expect(await ids()).toContain(uma);
    expect(await sugeridas(cena, outra)).toEqual([[movimentacao, 80, 'media']]);
  });

  it('a linha já conciliada não disputa mais: a que sobra pode ser alta', async () => {
    const [primeira, segunda] = [await tarifa('650.00', 9), await tarifa('650.00', 12)];
    const [nove = '', doze = ''] = await noExtrato(cena, [
      { centavos: -65_000n, dia: 9 },
      { centavos: -65_000n, dia: 12 },
    ]);
    expect((await sugeridas(cena, doze)).map(([, , confianca]) => confianca)).toEqual(['media', 'media']);
    await conciliarPar(cena, nove, primeira);
    expect(await sugeridas(cena, doze)).toEqual([[segunda, 80, 'alta']]);
  });

  it('D97: a linha de importação desfeita sai da lista e da disputa', async () => {
    const movimentacao = await tarifa('660.00');
    const [fica = ''] = await noExtrato(cena, [{ centavos: -66_000n }]);
    const [sai = ''] = await noExtrato(cena, [{ centavos: -66_000n }]);
    expect(await sugeridas(cena, fica)).toEqual([[movimentacao, 80, 'media']]);
    const { rows } = await dono.query<{ importacao_id: string }>(
      'select importacao_id from extrato_linhas where id = $1',
      [sai],
    );
    await naSessao(cena, desfazendo(cena, rows[0]?.importacao_id ?? ''));
    expect(await sugeridas(cena, fica)).toEqual([[movimentacao, 80, 'alta']]);
    expect((await tudo(cena, 200)).itens.map((item) => item.linha.id)).not.toContain(sai);
  });

  it('RN-01: nem movimentação nem linha de outra conta ou de outra empresa', async () => {
    const vizinha = await novaCenaDeConciliacao(app);
    await pagamento(vizinha, 67_000n);
    await novaParcela(vizinha, { tipo: 'pagar', centavos: 67_000n, dia: 10 });
    await lancarOk(cena, { contaId: cena.outraContaId, valor: '670.00', dataEfetiva: emDezembro(10) });
    const [daOutraConta = ''] = await noExtrato(cena, [{ centavos: -67_000n }], cena.outraContaId);
    const [daVizinha = ''] = await noExtrato(vizinha, [{ centavos: -67_000n }]);
    expect(await sugeridas(cena, await linha(-67_000n))).toEqual([]);
    const ids = (await tudo(cena, 200)).itens.map((item) => item.linha.id);
    expect(ids).not.toContain(daOutraConta);
    expect(ids).not.toContain(daVizinha);
  });
});

describe('paginação', () => {
  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
  });

  it('a mesma resposta com qualquer limite, da data mais nova para a mais antiga', async () => {
    for (const dia of [5, 6, 8, 8, 11]) await tarifa('10.00', dia);
    await tarifa('20.00', 20);
    const dias = [4, 5, 7, 8, 8, 9, 12, 14];
    await noExtrato(cena, [
      ...dias.map((dia) => ({ centavos: -1_000n, dia })),
      { centavos: -2_000n, dia: 20 },
      { centavos: -3_000n, dia: 20 },
    ]);
    const { itens, paginas } = await tudo(cena, 200);
    expect([itens.length, paginas]).toEqual([10, 1]);
    const posicoes = itens.map((item) => `${item.linha.data} ${item.linha.id}`);
    expect(posicoes).toEqual([...posicoes].sort().reverse());
    for (const limite of [1, 3, 5, 10]) {
      expect((await tudo(cena, limite)).itens, String(limite)).toEqual(itens);
    }
    expect((await tudo(cena, 5)).paginas).toBe(2);
  });

  it('só lê: nada muda na empresa', async () => {
    const contagem = async (): Promise<unknown> =>
      (
        await dono.query(
          `select (select count(*) from conciliacoes where organizacao_id = $1) as conciliacoes,
                  (select count(*) from movimentacoes where organizacao_id = $1) as livro,
                  (select count(*) from auditoria_logs where organizacao_id = $1) as auditorias,
                  (select count(*) from eventos_outbox where organizacao_id = $1) as eventos`,
          [cena.empresa],
        )
      ).rows;
    const antes = await contagem();
    await tudo(cena, 3);
    expect(await contagem()).toEqual(antes);
  });

  it('400: cursor estragado, conta ausente ou inválida, campo a mais', async () => {
    const recusa = async (consulta: object): Promise<string> => {
      const resposta = await pedir(cena, consulta);
      return `${String(resposta.status)} ${erroDe(resposta).codigo}`;
    };
    expect(await recusa({ cursor: 'xyz' })).toBe('400 cursor_invalido');
    expect(await recusa({ contaId: 'conta' })).toBe('400 validacao');
    expect(await recusa({ contaId: undefined })).toBe('400 validacao');
    expect(await recusa({ status: 'todas' })).toBe('400 validacao');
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

  it('financeiro vê; sem conciliar, ver títulos ou ver cadastros, 403 na rota inteira', async () => {
    expect((await pedir(cena, {}, await sessaoDe({ papel: 'financeiro' }))).status).toBe(200);
    const semAcesso: OpcoesVinculo[] = [
      { papel: 'operador' },
      { papel: 'financeiro', negadas: ['conciliacao.operar'] },
      { papel: 'financeiro', negadas: ['titulos.ver'] },
      { papel: 'financeiro', negadas: ['cadastros.ver'] },
    ];
    for (const opcoes of semAcesso) {
      const resposta = await pedir(cena, {}, await sessaoDe(opcoes));
      expect([resposta.status, erroDe(resposta).codigo]).toEqual([403, 'sem_permissao']);
    }
  });

  it('conta de outra empresa: 404; inativa: 422 conta_inativa (D102)', async () => {
    const vizinha = await novaCenaDeConciliacao(app);
    const deFora = await pedir(cena, { contaId: vizinha.contaId });
    expect([deFora.status, erroDe(deFora).codigo]).toEqual([404, 'nao_encontrado']);
    const { contaId } = cena;
    await dono.query('update contas_financeiras set ativo = false where id = $1', [contaId]);
    const inativa = await pedir(cena);
    expect(inativa.status).toBe(422);
    expect(erroDe(inativa)).toMatchObject({ codigo: 'conta_inativa', detalhes: { contaId } });
  });

  it('403 modulo_inativo sem o módulo bancario', async () => {
    await dono.query('delete from assinaturas_plataforma where id = $1', [cena.assinaturaId]);
    const resposta = await pedir(cena);
    expect([resposta.status, erroDe(resposta).codigo]).toEqual([403, 'modulo_inativo']);
  });
});
