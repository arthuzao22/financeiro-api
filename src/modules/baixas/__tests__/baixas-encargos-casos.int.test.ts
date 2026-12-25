// S6.4c1 · QA da D75 pela rota, no centavo: casos 4 a 7, 9, 10 e 13 a 15 do parecer (1 a 3 e 8 estão em
// baixas-encargos-sem-aprovacao), destino da regra, módulo, regra desativada, ordem das recusas e repetição.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import {
  inserirRegra,
  type NovaRegra,
  porPapel,
  type RegraDoCenario,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  dono,
  encerrarPools,
  inserirAnalitica,
  inserirCategoria,
  inserirCentro,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import {
  baixarParcela,
  inserirTituloCompleto,
  type LinhaDoTitulo,
  levarTituloA,
  type ParcelaDoTitulo,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { assinar, encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { type Comando, comPausa, quemEspera, statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar, manual, parcela, porValor } from '../../titulos/__tests__/apoio-de-edicao.js';
import { tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  gravadoNa,
  novaConta,
  novoTitulo,
  pagar,
  pagarOk,
  type RecusaDaBaixa,
  recusada,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo: cada app abre o próprio pool. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const EM_DIA = '2026-12-01';
const reais = (centavos: bigint): string => Dinheiro.deCentavos(centavos).paraDecimal();

/** Principal mais encargos, metade multa e metade juros: os dois contam. */
const corpoDe = (principal: bigint, encargos: bigint, extra: object = {}): object => ({
  valorPago: reais(principal + encargos),
  multa: reais(encargos / 2n),
  juros: reais(encargos - encargos / 2n),
  ...extra,
});

/** Sem mais nada, a R1: a partir de R$ 5.000,00. */
async function regraNa(
  cena: CenaDePagamento,
  dados: Partial<Omit<NovaRegra, 'organizacaoId'>> = {},
): Promise<RegraDoCenario> {
  const niveis = [porPapel(1, 1, 'admin_empresa')];
  return inserirRegra({ valorMinimo: '5000.00', niveis, ...dados, organizacaoId: cena.empresa });
}

async function comModulo(ate: string | null = null): Promise<CenaDePagamento> {
  const cena = await cenaDePagamento({}, app);
  await assinar({ organizacaoId: cena.empresa }, { modulos: ['aprovacoes'], ate });
  return cena;
}

async function comR1(): Promise<CenaDePagamento & { readonly r1: RegraDoCenario }> {
  const cena = await comModulo();
  return { ...cena, r1: await regraNa(cena) };
}

/** Sem aprovação; uma parcela por valor. */
async function semAprovacao(
  cena: CenaDePagamento,
  valores: readonly bigint[],
  extra: Partial<ParcelaDoTitulo> = {},
): Promise<TituloDaCena> {
  const parcelas = valores.map((valor) => ({ valor: reais(valor), vencimento: EM_DIA, ...extra }));
  const total = reais(valores.reduce((soma, valor) => soma + valor, 0n));
  return novoTitulo(cena, { total, parcelas, aprovado: false });
}

const doze = async (cena: CenaDePagamento): Promise<TituloDaCena> =>
  semAprovacao(
    cena,
    Array.from({ length: 12 }, () => 10_000n),
  );

/** Título de R$ 100,00 com o rateio dado. */
async function comRateio(cena: CenaDePagamento, rateio: readonly LinhaDoTitulo[]): Promise<TituloDaCena> {
  const { id, parcelas } = await inserirTituloCompleto({
    organizacaoId: cena.empresa,
    pessoaId: cena.pessoaId,
    criadoPor: cena.usuarioId,
    categoriaId: cena.categoriaId,
    valorTotal: '100.00',
    parcelas: [{ valor: '100.00', vencimento: EM_DIA }],
    rateio,
  });
  return { tituloId: id, parcelas, versao: 1 };
}

async function relido(titulo: TituloDaCena): Promise<TituloDaCena> {
  const { rows } = await dono.query<{ versao: number }>('select versao from titulos where id = $1', [
    titulo.tituloId,
  ]);
  return { ...titulo, versao: rows[0]?.versao ?? 0 };
}

/** Limite, informado e total com encargos, em centavos. */
const recusaDe = (limite: bigint, informado: bigint, total: bigint): RecusaDaBaixa => ({
  status: 422,
  codigo: 'encargos_exigem_aprovacao',
  detalhes: {
    limite: reais(limite),
    informado: reais(informado),
    excesso: reais(informado - limite),
    totalComEncargos: reais(total),
  },
});

/** A baixa passa e a conta perde exatamente o valor pago. */
async function pagaExato(cena: CenaDePagamento, titulo: TituloDaCena, corpo: object): Promise<TituloDaCena> {
  const antes = Dinheiro.deTexto(await saldoDe(cena.contaId));
  const registrada = await pagarOk(cena, titulo, corpo);
  const pago = Dinheiro.deTexto(registrada.baixa.valorPago);
  expect(await saldoDe(cena.contaId)).toBe(antes.subtrair(pago).paraDecimal());
  return depoisDe(titulo, registrada);
}

const ENORME = 5_000_000n;
const LIVRE = corpoDe(10_000n, ENORME);
const RECUSA_DO_ENORME = recusaDe(489_999n, ENORME, 5_010_000n);

describe('D75 (a): o que entra na conta', () => {
  it('caso 4: as duas baixas da mesma parcela', async () => {
    const cena = await comR1();
    const titulo = await pagaExato(cena, await doze(cena), corpoDe(5_000n, 200_000n));
    const recusa = await recusada(cena, { titulo, corpo: corpoDe(5_000n, 180_000n) });
    expect(recusa).toEqual(recusaDe(379_999n, 380_000n, 500_000n));
    await pagaExato(cena, titulo, corpoDe(5_000n, 179_999n));
  });

  it('caso 5: a baixa estornada da outra parcela sai da conta', async () => {
    const cena = await comR1();
    const pago = await pagaExato(cena, await doze(cena), corpoDe(10_000n, 200_000n));
    const segunda = (encargos: bigint): object => corpoDe(10_000n, encargos, { parcelaId: pago.parcelas[1] });
    const antes = await recusada(cena, { titulo: pago, corpo: segunda(180_000n) });
    expect(antes).toEqual(recusaDe(179_999n, 180_000n, 500_000n));

    await baixarParcela(pago.parcelas[0] ?? '', '0.00');
    const titulo = await relido(pago);
    const depois = await recusada(cena, { titulo, corpo: segunda(380_000n) });
    expect(depois).toEqual(recusaDe(379_999n, 380_000n, 500_000n));
    await pagaExato(cena, titulo, segunda(379_999n));
  });

  it('caso 6: a multa prevista também conta', async () => {
    const cena = await comR1();
    const titulo = await semAprovacao(cena, [499_000n], { multaPct: '2' });
    const corpo = corpoDe(499_000n, 9_980n, { dataEfetiva: '2026-12-11' });
    expect(await recusada(cena, { titulo, corpo })).toEqual(recusaDe(999n, 9_980n, 508_980n));
  });

  it('caso 7: o desconto não abate a multa', async () => {
    const cena = await comR1();
    const titulo = await semAprovacao(cena, [499_000n]);
    const corpo = { valorPago: '4990.00', multa: '10.00', desconto: '10.00' };
    expect(await recusada(cena, { titulo, corpo })).toEqual(recusaDe(999n, 1_000n, 500_000n));
  });

  it('as outras parcelas já alcançam a faixa: limite zero, e sem encargo ainda paga', async () => {
    const cena = await comR1();
    const titulo = await pagaExato(cena, await doze(cena), corpoDe(10_000n, 200_000n));
    await dono.query('update regras_aprovacao set valor_minimo = 3000 where id = $1', [cena.r1.id]);
    const segunda = (encargos: bigint): object =>
      corpoDe(10_000n, encargos, { parcelaId: titulo.parcelas[1] });
    expect(await recusada(cena, { titulo, corpo: segunda(1n) })).toEqual(recusaDe(0n, 1n, 320_001n));
    await pagaExato(cena, titulo, segunda(0n));
  });
});

describe('D75 (b, c, d): faixas', () => {
  it('caso 9: já na faixa e em atraso, a multa prevista mais R$ 50,00', async () => {
    const cena = await comR1();
    const novo = async (): Promise<TituloDaCena> => semAprovacao(cena, [600_000n], { multaPct: '2' });
    const atrasado = (encargos: bigint): object => corpoDe(600_000n, encargos, { dataEfetiva: '2026-12-11' });
    const titulo = await novo();
    expect(await recusada(cena, { titulo, corpo: atrasado(17_001n) })).toEqual(
      recusaDe(17_000n, 17_001n, 617_001n),
    );
    await pagaExato(cena, titulo, atrasado(17_000n));
    await pagaExato(cena, await novo(), atrasado(16_999n));
  });

  it('caso 10: na faixa da R1, a R2 barra antes da tolerância', async () => {
    const cena = await comR1();
    await regraNa(cena, { nome: 'R2', valorMinimo: '10000.00' });
    const titulo = await semAprovacao(cena, [999_000n]);
    for (const informado of [1_000n, 6_000n]) {
      const recusa = await recusada(cena, { titulo, corpo: corpoDe(999_000n, informado) });
      expect(recusa).toEqual(recusaDe(999n, informado, 999_000n + informado));
    }
    await pagaExato(cena, titulo, corpoDe(999_000n, 999n));
  });

  it('R2 longe: com as duas condições violadas, vale a tolerância, que é menor', async () => {
    const cena = await comR1();
    await regraNa(cena, { nome: 'R2', valorMinimo: '10100.00' });
    const titulo = await semAprovacao(cena, [999_000n]);
    const recusa = await recusada(cena, { titulo, corpo: corpoDe(999_000n, 12_000n) });
    expect(recusa).toEqual(recusaDe(5_000n, 12_000n, 1_011_000n));
  });

  it('caso 13: aprovado com R$ 9.000,00 e reduzido para R$ 4.000,00 conta como nunca aprovado', async () => {
    const cena = await comR1();
    const reduzido = async (): Promise<TituloDaCena> => {
      const parcelas = [{ valor: '9000.00', vencimento: EM_DIA }];
      const titulo = await novoTitulo(cena, { total: '9000.00', parcelas });
      const corpo = {
        versao: titulo.versao,
        justificativa: 'Fornecedor reviu o valor',
        parcelamento: manual(parcela('4000.00', EM_DIA, titulo.parcelas[0])),
        rateio: porValor([cena.categoriaId, '4000.00']),
      };
      const editado = tituloDe(statusDe(await editar(app, cena.sessao, { id: titulo.tituloId, corpo }), 200));
      expect(editado).toMatchObject({ status: 'aberto', aprovadoEm: null });
      return { ...titulo, versao: editado.versao };
    };
    const titulo = await reduzido();
    for (const informado of [100_000n, 100_001n]) {
      const recusa = await recusada(cena, { titulo, corpo: corpoDe(400_000n, informado) });
      expect(recusa).toEqual(recusaDe(99_999n, informado, 400_000n + informado));
    }
    await pagaExato(cena, titulo, corpoDe(400_000n, 99_999n));
  });

  it('caso 15: regra com valor máximo não é contornada pagando mais multa', async () => {
    const cena = await comModulo();
    await regraNa(cena, { valorMaximo: '10000.00' });
    const titulo = await semAprovacao(cena, [10_000n]);
    expect(await recusada(cena, { titulo, corpo: LIVRE })).toEqual(RECUSA_DO_ENORME);
  });

  it('o título aprovado segue só a D69, mesmo com o total na faixa', async () => {
    const cena = await comR1();
    const parcelas = [{ valor: '4999.00', vencimento: EM_DIA }];
    const titulo = await novoTitulo(cena, { total: '4999.00', parcelas });
    expect(await recusada(cena, { titulo, corpo: corpoDe(499_900n, 5_001n) })).toEqual({
      status: 422,
      codigo: 'baixa_acima_do_aprovado',
      detalhes: { limite: '50.00', informado: '50.01', excesso: '0.01' },
    });
    await pagaExato(cena, titulo, corpoDe(499_900n, 5_000n));
  });
});

describe('caso 14: a quem a regra não se aplica', () => {
  it('só a mesma linha do rateio com a categoria (ou filha dela) e o centro da regra', async () => {
    const cena = await comModulo();
    const { empresa: organizacaoId } = cena;
    const marketing = await inserirCategoria({ organizacaoId });
    const ads = await inserirAnalitica({ organizacaoId, paiId: marketing });
    const loja = await inserirCentro({ organizacaoId });
    const caixa = await inserirCentro({ organizacaoId, paiId: loja });
    await regraNa(cena, { categoriaIds: [marketing], centroCustoIds: [loja] });

    const corpo = corpoDe(10_000n, 490_000n);
    const separados = [
      { categoriaId: ads, valor: '1.00' },
      { centroCustoId: caixa, valor: '99.00' },
    ];
    await pagaExato(cena, await comRateio(cena, [{ valor: '100.00' }]), corpo);
    await pagaExato(cena, await comRateio(cena, separados), corpo);
    const titulo = await comRateio(cena, [
      { valor: '99.00' },
      { categoriaId: ads, centroCustoId: caixa, valor: '1.00' },
    ]);
    expect(await recusada(cena, { titulo, corpo })).toEqual(recusaDe(489_999n, 490_000n, 500_000n));
  });

  it('S6.5, cenário 9: título a receber, com a regra ativa; entra na conta', async () => {
    const cena = await comR1();
    const parcelas = [{ valor: '100.00', vencimento: EM_DIA }];
    const titulo = await novoTitulo(cena, { tipo: 'receber', total: '100.00', parcelas, aprovado: false });
    const { baixa } = await pagarOk(cena, titulo, LIVRE);
    expect(baixa).toMatchObject({ principal: '100.00', multa: '25000.00', juros: '25000.00' });
    expect(await saldoDe(cena.contaId)).toBe('60100.00');
  });

  it('módulo não contratado, com a regra ativa', async () => {
    const cena = await cenaDePagamento({}, app);
    await regraNa(cena);
    await pagaExato(cena, await semAprovacao(cena, [10_000n]), LIVRE);
  });

  it('módulo vencido, mesmo com outro título aguardando aprovação', async () => {
    const cena = await comModulo('2026-01-31');
    await regraNa(cena);
    const aguardando = await semAprovacao(cena, [600_000n]);
    await levarTituloA(aguardando.tituloId, 'aguardando_aprovacao');
    await pagaExato(cena, await semAprovacao(cena, [10_000n]), LIVRE);
  });
});

describe('D75 (h) e repetição', () => {
  /** Rejeitado e reaberto sem aprovação: a solicitação rejeitada fica no histórico. */
  async function rejeitadoAntes(cena: CenaDePagamento): Promise<TituloDaCena> {
    const titulo = await semAprovacao(cena, [10_000n]);
    await levarTituloA(titulo.tituloId, 'rejeitado');
    await levarTituloA(titulo.tituloId, 'aberto');
    return relido(titulo);
  }

  it('pedido rejeitado antes: a regra ativa barra; desativada, o mesmo corpo passa com chave nova', async () => {
    const cena = await comR1();
    const alvo = { titulo: await rejeitadoAntes(cena), corpo: LIVRE };
    const chave = novaChave('baixas');
    expect(await recusada(cena, alvo, { chave })).toEqual(RECUSA_DO_ENORME);

    const desativada = await alterar(cena, { id: cena.r1.id, corpo: { versao: 1, ativo: false } });
    statusDe(desativada, 200);
    const repetida = await pagar(cena, alvo, { chave });
    expect(repetida.headers['idempotent-replayed']).toBe('true');
    expect([repetida.status, erroDe(repetida).codigo]).toEqual([422, 'encargos_exigem_aprovacao']);
    await pagaExato(cena, alvo.titulo, LIVRE);
  });

  it('depois da recusa, a chave usada não serve para outro valor; uma nova paga, uma vez só', async () => {
    const cena = await comR1();
    const titulo = await semAprovacao(cena, [10_000n]);
    const [usada, nova] = [novaChave('baixas'), novaChave('baixas')];
    const dentro = { titulo, corpo: corpoDe(10_000n, 489_999n) };
    expect(await recusada(cena, { titulo, corpo: LIVRE }, { chave: usada })).toEqual(RECUSA_DO_ENORME);
    expect(await recusada(cena, dentro, { chave: usada })).toMatchObject({ codigo: 'idempotencia_conflito' });
    const paga = statusDe(await pagar(cena, dentro, { chave: nova }), 201);
    const depois = await gravadoNa(cena);
    expect(statusDe(await pagar(cena, dentro, { chave: nova }), 201).body).toEqual(paga.body);
    expect(await gravadoNa(cena)).toEqual(depois);
    expect(await saldoDe(cena.contaId)).toBe('5000.01');
  });
});

describe('ordem das recusas', () => {
  it('conta inativa vem antes do limite', async () => {
    const cena = await comR1();
    const contaId = await novaConta(cena.empresa, '10.00', false);
    const alvo = { titulo: await semAprovacao(cena, [10_000n]), corpo: { ...LIVRE, contaId } };
    expect(await recusada(cena, alvo)).toMatchObject({ status: 422, codigo: 'conta_inativa' });
  });

  it('perde a permissão enquanto espera a regra → 403, não 422, e nada gravado', async () => {
    const cena = await comR1();
    const alvo = { titulo: await semAprovacao(cena, [10_000n]), corpo: LIVRE };
    const antes = await gravadoNa(cena);
    const naRegra: Comando = ['select 1 from regras_aprovacao where id = $1 for update', [cena.r1.id]];
    const resposta = await comPausa([naRegra], async ({ pid, soltar }): Promise<Response> => {
      const baixa = pagar(cena, alvo);
      await quemEspera(pid);
      await dono.query(
        `update organizacao_usuarios set permissoes_negadas = '{baixas.registrar}' where organizacao_id = $1`,
        [cena.empresa],
      );
      await soltar();
      return baixa;
    });
    expect([resposta.status, erroDe(resposta).codigo]).toEqual([403, 'sem_permissao']);
    expect(await gravadoNa(cena)).toEqual(antes);
  });
});
