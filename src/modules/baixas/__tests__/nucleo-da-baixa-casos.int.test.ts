// S6.6b (QA) · o lote no Postgres real: aprovado com não aprovado (D69, D75), a receber com encargos altos (D80 d),
// título e parcela de outra empresa, falha depois do livro (RN-18) e um comprovante para vários títulos (D82 h).
import { afterAll, describe, expect, it } from 'vitest';
import { cancelarTitulo, levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { AppError } from '../../../shared/errors/index.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import type { BaixasGravadas, FachadaDaBaixa } from '../services/fachada-da-baixa.js';
import type { PedidoDeBaixas } from '../services/pedido-de-baixas.js';
import { comprovanteNa, tirar, vinculosDe } from './apoio-do-comprovante.js';
import { comGatilho, type GatilhoDeTeste } from './apoio-do-livro-gravado.js';
import { loteNaCena, nucleoCom, pagando, parcelaDe, pedidoNa } from './apoio-do-lote.js';
import { FACHADA_DE_VARIAS, type Pagamento, recusadosEm, recusaDe } from './apoio-do-nucleo.js';
import { gravadoComPedidos } from './apoio-do-pedido-de-excesso.js';
import { novaSala, pedirTeto, type Sala, semAprovacao } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  classificacoesDe,
  gravadoNa,
  movimentacoesNa,
  novoTitulo,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const cena = async (): Promise<CenaDePagamento> => cenaDePagamento({}, app);
const EM_DIA = { valor: '1000.00', vencimento: '2026-12-10' };

/** Recusa que não grava nada na cena. */
async function semGravar(
  sala: CenaDePagamento,
  pagamentos: readonly Pagamento[],
  mudancas: Partial<PedidoDeBaixas> = {},
): Promise<AppError | null> {
  const antes = await gravadoNa(sala);
  const erro = await recusaDe(loteNaCena(sala, pagamentos, mudancas));
  expect(erro).not.toBeNull();
  expect(await gravadoNa(sala)).toEqual(antes);
  return erro;
}

describe('aprovado e não aprovado no mesmo lote', () => {
  it('cada um com o próprio limite: no centavo os dois passam; um acima só recusa o dele', async () => {
    const sala = await novaSala(app);
    const aprovado = await novoTitulo(sala, { parcelas: [EM_DIA] });
    const semAprovar = await semAprovacao(sala, [245_000n, 245_000n]);
    // Aprovado: 2% de 100000. Não aprovado: 490000 + 9999 fica um centavo antes da regra de 500000.
    const lote = (doAprovado: bigint, doOutro: bigint): Pagamento[] => [
      pagando(semAprovar, 0, [245_000n, { multa: 5_000n }]),
      pagando(aprovado, 0, [100_000n, { juros: doAprovado }]),
      pagando(semAprovar, 1, [245_000n, { juros: doOutro }]),
    ];
    const [q1, q2] = [parcelaDe(semAprovar, 0), parcelaDe(semAprovar, 1)];
    const p1 = parcelaDe(aprovado, 0);
    const recusadosCom = async (...encargos: [bigint, bigint]): Promise<unknown> =>
      recusadosEm(await semGravar(sala, lote(...encargos))).map(({ parcelaId, codigo, limite }) => [
        parcelaId,
        codigo,
        limite,
      ]);
    const acimaDoAprovado = [p1, 'baixa_acima_do_aprovado', '20.00'];
    const exigem = [
      [q1, 'encargos_exigem_aprovacao', '49.99'],
      [q2, 'encargos_exigem_aprovacao', '49.99'],
    ];
    expect(await recusadosCom(2_001n, 4_999n)).toEqual([acimaDoAprovado]);
    expect(await recusadosCom(2_000n, 5_000n)).toEqual(exigem);
    expect(await recusadosCom(2_001n, 5_000n)).toEqual([...exigem, acimaDoAprovado]);
    const { movimentacao } = await loteNaCena(sala, lote(2_000n, 4_999n));
    expect(await classificacoesDe(movimentacao.id)).toEqual({ multa_paga: '50.00', juros_pagos: '69.99' });
    // 1000000 − (490000 + 100000 + 5000 + 2000 + 4999)
    expect(await saldoDe(sala.contaId)).toBe('3980.01');
  });
});

describe('D82 g: a versão sobe uma vez por título', () => {
  it('três parciais do mesmo título, que segue aberto: a versão seguinte serve ao próximo lote', async () => {
    const sala = await cena();
    const titulo = await novoTitulo(sala, { total: '3000.00', parcelas: [EM_DIA, EM_DIA, EM_DIA] });
    const parciais = (versao: number): Pagamento[] =>
      [2, 0, 1].map((indice) => pagando({ ...titulo, versao }, indice, [10_000n]));
    await loteNaCena(sala, parciais(titulo.versao));
    const { rows } = await dono.query('select status, versao from titulos where id = $1', [titulo.tituloId]);
    expect(rows).toEqual([{ status: 'aberto', versao: titulo.versao + 1 }]);
    await loteNaCena(sala, parciais(titulo.versao + 1));
    expect(await saldoDe(sala.contaId)).toBe('9400.00');
  });
});

describe('D80 d: a receber não tem limite', () => {
  it('dois títulos com encargos acima do principal e da regra: passa, e o aviso não sai', async () => {
    const sala = await novaSala(app);
    const opcoes = { tipo: 'receber', aprovado: false, parcelas: [EM_DIA] } as const;
    const [t1, t2] = [await novoTitulo(sala, opcoes), await novoTitulo(sala, opcoes)];
    const { movimentacao, cadastrosAlterados } = await loteNaCena(sala, [
      pagando(t1, 0, [100_000n, { multa: 700_000n, juros: 50_001n }]),
      pagando(t2, 0, [100_000n, { multa: 1n, juros: 900_000n }]),
    ]);
    expect(await classificacoesDe(movimentacao.id)).toEqual({
      multa_recebida: '7000.01',
      juros_recebidos: '9500.01',
    });
    expect(await saldoDe(sala.contaId)).toBe('28500.02');
    expect([...cadastrosAlterados]).toEqual([]);
  });
});

describe('outra empresa no meio do lote', () => {
  const inexistente = (tituloId: string): object => ({
    tituloId,
    codigo: 'nao_encontrado',
    recurso: 'Título',
  });

  it('em qualquer estado, versão, tipo ou pessoa: responde como um id que não existe', async () => {
    const [sala, alheia] = [await cena(), await cena()];
    const [t1, t2] = [await novoTitulo(sala), await novoTitulo(sala)];
    const aguardando = await novoTitulo(alheia, { aprovado: false });
    await levarTituloA(aguardando.tituloId, 'aguardando_aprovacao');
    const cancelado = await novoTitulo(alheia, { aprovado: false });
    await cancelarTitulo(cancelado.tituloId);
    const deFora: readonly TituloDaCena[] = [
      await novoTitulo(alheia),
      { ...(await novoTitulo(alheia)), versao: 9 },
      await novoTitulo(alheia, { tipo: 'receber', aprovado: false }),
      aguardando,
      cancelado,
      { ...t1, tituloId: novoUuidV7() },
    ];
    const antes = await gravadoNa(alheia);
    for (const outro of deFora) {
      const [a, b] = [pagando(t1, 0, [100_000n]), pagando(t2, 0, [100_000n])];
      const erro = await semGravar(sala, [a, pagando(outro, 0, [100_001n]), b]);
      expect(erro?.detalhes).toEqual({ recusados: [inexistente(outro.tituloId)] });
    }
    expect(await gravadoNa(alheia)).toEqual(antes);
  });

  it('a parcela alheia num título próprio, e o arquivo e a conta alheios, também não aparecem', async () => {
    const [sala, alheia] = [await cena(), await cena()];
    const [t1, t2, deFora] = [await novoTitulo(sala), await novoTitulo(sala), await novoTitulo(alheia)];
    const parcela = parcelaDe(deFora, 0);
    const trocada = { ...pagando(t1, 0, [100_000n]), parcela };
    const erro = await semGravar(sala, [pagando(t2, 0, [100_000n]), trocada]);
    const recusado = { tituloId: t1.tituloId, parcelaId: parcela };
    expect(erro?.detalhes).toEqual({
      recusados: [{ ...recusado, codigo: 'nao_encontrado', recurso: 'Parcela' }],
    });
    const itens = [pagando(t1, 0, [100_000n]), pagando(t2, 0, [100_000n])];
    const comprovanteArquivoId = await comprovanteNa(alheia);
    expect(await semGravar(sala, itens, { comprovanteArquivoId })).toMatchObject({
      codigo: 'arquivo_inexistente',
      detalhes: { arquivoId: comprovanteArquivoId },
    });
    expect((await semGravar(sala, itens, { contaId: alheia.contaId }))?.codigo).toBe('conta_inexistente');
  });

  it('com a chave de um lote já pago: recusa, sem devolver a baixa', async () => {
    const [sala, alheia] = [await cena(), await cena()];
    const [t1, t2, deFora] = [await novoTitulo(sala), await novoTitulo(sala), await novoTitulo(alheia)];
    const pagarCom = (outro: TituloDaCena): Pagamento[] => [
      pagando(t1, 0, [100_000n]),
      pagando(outro, 0, [100_000n]),
    ];
    await loteNaCena(sala, pagarCom(t2), { chave: 'lote-0001' });
    const erro = await semGravar(sala, pagarCom(deFora), { chave: 'lote-0001' });
    expect(recusadosEm(erro)).toEqual([inexistente(deFora.tituloId)]);
  });
});

const FALHA = 'falha de propósito';

const falhaAoReler: FachadaDaBaixa<null, BaixasGravadas> = {
  ...FACHADA_DE_VARIAS,
  reler: async () => Promise.reject(new Error(FALHA)),
};

/** Depois das conferências do fechamento: o último passo antes do COMMIT. */
const falhaNaResposta: FachadaDaBaixa<null, BaixasGravadas> = {
  ...FACHADA_DE_VARIAS,
  paraDto: () => {
    throw new Error(FALHA);
  },
};

describe('RN-18: falha depois do livro não deixa nada', () => {
  /** Dois títulos, com encargo, comprovante e pedido de excesso a encerrar. */
  async function completo(): Promise<{ sala: Sala; itens: Pagamento[]; extra: Partial<PedidoDeBaixas> }> {
    const sala = await novaSala(app);
    const [t1, t2] = [await semAprovacao(sala, [100_000n, 50_000n]), await semAprovacao(sala, [30_000n])];
    await pedirTeto(sala, t2, { teto: 900_000n });
    const itens = [
      pagando(t1, 0, [100_000n, { multa: 100n }]),
      pagando(t2, 0, [30_000n]),
      pagando(t1, 1, [20_000n]),
    ];
    return { sala, itens, extra: { comprovanteArquivoId: await comprovanteNa(sala), chave: 'lote-0001' } };
  }

  /** A mesma chave paga depois: a falha não a queimou. */
  async function pagaDepois(sala: Sala, itens: Pagamento[], extra: Partial<PedidoDeBaixas>): Promise<void> {
    await loteNaCena(sala, itens, extra);
    expect(await movimentacoesNa(sala.empresa)).toBe(1);
    expect(await saldoDe(sala.contaId)).toBe('8499.00');
  }

  it.each([
    ['ao reler os títulos', falhaAoReler],
    ['ao montar a resposta', falhaNaResposta],
  ])('%s', async (_onde, fachada) => {
    const { sala, itens, extra } = await completo();
    const antes = await gravadoComPedidos(sala);
    await expect(nucleoCom(fachada).registrar(pedidoNa(sala, itens, extra))).rejects.toThrow(FALHA);
    expect(await gravadoComPedidos(sala)).toEqual(antes);
    await pagaDepois(sala, itens, extra);
  });

  const falhaEm = (evento: string, condicao: string): GatilhoDeTeste => ({
    evento,
    corpo: `if ${condicao} then raise exception '${FALHA}'; end if`,
  });
  it.each([
    [
      'no segundo título, com o primeiro já baixado',
      falhaEm('before update on titulos', `new.status = 'liquidado'`),
    ],
    ['na auditoria das baixas', falhaEm('before insert on auditoria_logs', `new.acao = 'baixa.pagar'`)],
    [
      'ao encerrar o pedido de excesso',
      falhaEm('before update on solicitacoes_aprovacao', `new.status = 'cancelada'`),
    ],
  ])('%s', async (_onde, gatilho) => {
    const { sala, itens, extra } = await completo();
    const antes = await gravadoComPedidos(sala);
    await comGatilho(sala.empresa, gatilho, async () =>
      expect(loteNaCena(sala, itens, extra)).rejects.toThrow(FALHA),
    );
    expect(await gravadoComPedidos(sala)).toEqual(antes);
    await pagaDepois(sala, itens, extra);
  });
});

describe('D82 h: um comprovante para vários títulos', () => {
  interface ComArquivo {
    readonly sala: CenaDePagamento;
    readonly titulos: readonly [TituloDaCena, TituloDaCena, TituloDaCena];
    readonly arquivoId: string;
  }

  /** T1 com duas parcelas, T2 e T3 com uma. */
  async function comArquivo(): Promise<ComArquivo> {
    const sala = await cena();
    const t1 = await novoTitulo(sala, { total: '2000.00', parcelas: [EM_DIA, EM_DIA] });
    const titulos = [t1, await novoTitulo(sala), await novoTitulo(sala)] as const;
    return { sala, titulos, arquivoId: await comprovanteNa(sala) };
  }

  const itensDe = ([t1, t2, t3]: ComArquivo['titulos']): Pagamento[] => [
    pagando(t1, 0, [100_000n]),
    pagando(t2, 0, [100_000n]),
    pagando(t1, 1, [100_000n]),
    pagando(t3, 0, [100_000n]),
  ];

  it('21: um anexo por título, não por parcela, na mesma movimentação e com a auditoria de cada um', async () => {
    const { sala, titulos, arquivoId } = await comArquivo();
    const { movimentacao } = await loteNaCena(sala, itensDe(titulos), { comprovanteArquivoId: arquivoId });
    for (const { tituloId } of titulos) {
      expect(await vinculosDe(tituloId)).toMatchObject([
        { arquivo: arquivoId, baixa: movimentacao.id, ativo: true },
      ]);
    }
    const { rows } = await dono.query<{ titulo: string }>(
      `select entidade_id as titulo from auditoria_logs where organizacao_id = $1 and acao = 'titulo.anexar'`,
      [sala.empresa],
    );
    expect(rows.map(({ titulo }) => titulo).sort()).toEqual(titulos.map((t) => t.tituloId).sort());
  });

  it.each([0, 1, 2])('já ativo só no título %i → 409 com o anexo dele, e nenhum é pago', async (indice) => {
    const { sala, titulos, arquivoId } = await comArquivo();
    const [t1, t2, t3] = titulos;
    const comAnexo = titulos[indice] ?? t1;
    const parcial = await loteNaCena(sala, [pagando(comAnexo, 0, [1_000n])], {
      comprovanteArquivoId: arquivoId,
    });
    const agora = (t: TituloDaCena): TituloDaCena => (t === comAnexo ? { ...t, versao: t.versao + 1 } : t);
    const itens = [agora(t1), agora(t2), agora(t3)].map((t) => pagando(t, 0, [50_000n]));
    const erro = await semGravar(sala, itens, { comprovanteArquivoId: arquivoId });
    const [anexo] = await vinculosDe(comAnexo.tituloId);
    expect([erro?.status, erro?.codigo, erro?.detalhes]).toEqual([
      409,
      'anexo_ja_vinculado',
      { anexoId: anexo?.id },
    ]);
    expect(anexo?.baixa).toBe(parcial.movimentacao.id);
    expect(await movimentacoesNa(sala.empresa)).toBe(1);
  });

  it('repetir a chave: com o mesmo arquivo ou sem ele, a mesma baixa; com outro, 409; nunca anexa', async () => {
    const { sala, titulos, arquivoId } = await comArquivo();
    const itens = itensDe(titulos);
    const pedido = { chave: 'lote-0001', comprovanteArquivoId: arquivoId };
    const { movimentacao } = await loteNaCena(sala, itens, pedido);
    const [, t2] = titulos;
    const [anexo] = await vinculosDe(t2.tituloId);
    await tirar(sala, t2.tituloId, { anexoId: anexo?.id ?? '' });
    const depois = await gravadoNa(sala);
    // Tirado de um título depois, o arquivo continua sendo o da baixa.
    for (const mudancas of [pedido, { chave: 'lote-0001' }]) {
      expect((await loteNaCena(sala, itens, mudancas)).movimentacao.id).toBe(movimentacao.id);
    }
    const outro = { ...pedido, comprovanteArquivoId: await comprovanteNa(sala) };
    expect((await semGravar(sala, itens, outro))?.codigo).toBe('idempotencia_conflito');
    expect(await gravadoNa(sala)).toEqual(depois);
  });

  it('pago sem arquivo, repetir com ele → 409 até estar em todos os títulos da movimentação', async () => {
    const { sala, titulos, arquivoId } = await comArquivo();
    const itens = itensDe(titulos);
    const { movimentacao } = await loteNaCena(sala, itens, { chave: 'lote-0001' });
    const pedido = { chave: 'lote-0001', comprovanteArquivoId: arquivoId };
    for (const { tituloId } of titulos) {
      expect((await semGravar(sala, itens, pedido))?.codigo).toBe('idempotencia_conflito');
      await dono.query(
        `insert into titulo_anexos (id, organizacao_id, titulo_id, arquivo_id, tipo, movimentacao_id, vinculado_por)
         values ($1, $2, $3, $4, 'comprovante', $5, $6)`,
        [novoUuidV7(), sala.empresa, tituloId, arquivoId, movimentacao.id, sala.usuarioId],
      );
    }
    expect((await loteNaCena(sala, itens, pedido)).movimentacao.id).toBe(movimentacao.id);
  });
});
