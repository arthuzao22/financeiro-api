// S7.7a · o que a conciliação ativa impede: estornar a movimentação (D83 k, D84 b) e desfazer a importação da
// linha (D97); e as corridas entre eles. Cenários 31 a 41 das regras, em centavos. A ordem das corridas é forçada
// pela trava da conta, sem espera fixa.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { transferirOk } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { travaDaConta } from '../../baixas/__tests__/apoio-da-avulsa.js';
import {
  centavosEm,
  estornadaDe,
  estornarOk,
  incoerenciasNa,
  noBanco,
  pedirEstorno,
} from '../../baixas/__tests__/apoio-do-estorno.js';
import {
  movimentacoesNa,
  novoTitulo,
  pagarOk,
  vencerReserva,
} from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { ver } from '../../extratos/__tests__/apoio-das-importacoes.js';
import { emOrdem } from '../../titulos/__tests__/apoio-de-corridas.js';
import {
  ativasNa,
  avulsa,
  type Conciliada,
  conciliar,
  conciliarOk,
  desfazerConciliacao,
  desfazerImportacao,
  importacaoDa,
  linhas,
  recusadoSemGravar,
  resumo,
} from './apoio-da-conciliacao.js';
import { type Cena, noExtrato, novaCenaDeConciliacao, pagamento } from './apoio-das-sugestoes.js';

const app = novaApp();
let cena: Cena;

beforeEach(async () => {
  cena = await novaCenaDeConciliacao(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const conciliadaPor = ({ id: conciliacaoId, contaId }: Conciliada, movimentacaoId: string): object => ({
  status: 422,
  codigo: 'movimentacao_conciliada',
  detalhes: { movimentacaoId, contaId, conciliacaoId },
});
const estornoRecusado = async (id: string): Promise<unknown> =>
  recusadoSemGravar(cena, async () => pedirEstorno(cena, { id }));

describe('D83 k: estornar conciliada', () => {
  it('31 e 34: a baixa com multa é recusada; desfeita a conciliação, volta inteira', async () => {
    const titulo = await novoTitulo(cena);
    const pago = { valorPago: '1020.00', multa: '20.00', dataEfetiva: '2026-12-11' };
    const { baixa } = await pagarOk(cena, titulo, pago);
    const criada = await conciliarOk(cena, { linhas: await linhas(cena, -102_000n), movs: [baixa.id] });
    const saldo = await centavosEm(cena.contaId);
    expect(await estornoRecusado(baixa.id)).toEqual(conciliadaPor(criada, baixa.id));
    expect((await noBanco(titulo.tituloId)).parcelas).toEqual(['liquidada 100000']);

    await desfazerConciliacao(cena, criada.id);
    await estornarOk(cena, baixa.id);
    expect((await centavosEm(cena.contaId)) - saldo).toBe(102_000n);
    expect((await noBanco(titulo.tituloId)).parcelas).toEqual(['aberta 0']);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('32: a tarifa', async () => {
    const id = await avulsa(cena, -1_290n);
    const criada = await conciliarOk(cena, { linhas: await linhas(cena, -1_290n), movs: [id] });
    expect(await estornoRecusado(id)).toEqual(conciliadaPor(criada, id));
  });

  it('33: na transferência, uma perna conciliada recusa as duas, por qualquer uma', async () => {
    const { outraContaId } = cena;
    const { saida, entrada } = await transferirOk(cena);
    const doB = { linhas: await noExtrato(cena, [{ centavos: 150_000n }], outraContaId), movs: [entrada.id] };
    const emB = await conciliarOk(cena, { ...doB, contaId: outraContaId });
    expect(await estornoRecusado(saida.id)).toEqual(conciliadaPor(emB, entrada.id));
    expect(await estornoRecusado(entrada.id)).toEqual(conciliadaPor(emB, entrada.id));
    expect(emB.contaId).toBe(outraContaId);

    const emA = await conciliarOk(cena, { linhas: await linhas(cena, -150_000n), movs: [saida.id] });
    expect(await estornoRecusado(saida.id)).toEqual(conciliadaPor(emA, saida.id));
    expect(await estornoRecusado(entrada.id)).toEqual(conciliadaPor(emB, entrada.id));
    await desfazerConciliacao(cena, emB.id);
    expect(await estornoRecusado(entrada.id)).toEqual(conciliadaPor(emA, saida.id));
    await desfazerConciliacao(cena, emA.id);
    expect((await estornarOk(cena, entrada.id)).estornoDaOutraPerna?.estornoDeId).toBe(saida.id);
  });

  it('35 e 36: já estornada e depois conciliada: outra chave dá estorno_existente; a mesma, o estorno', async () => {
    for (const id of [await pagamento(cena, 6_000n), await avulsa(cena, -6_000n)]) {
      const chave = novaChave('estorno');
      const { estorno } = estornadaDe(await pedirEstorno(cena, { id }, { chave }));
      await conciliarOk(cena, { linhas: await linhas(cena, -6_000n), movs: [id] });
      expect(await estornoRecusado(id)).toEqual({
        status: 409,
        codigo: 'estorno_existente',
        detalhes: { estornoId: estorno.id },
      });
      const antes = await movimentacoesNa(cena.empresa);
      expect(estornadaDe(await pedirEstorno(cena, { id }, { chave })).estorno).toEqual(estorno);
      // Sem a resposta guardada, quem responde é a chave do livro.
      await vencerReserva(chave);
      expect(estornadaDe(await pedirEstorno(cena, { id }, { chave })).estorno).toEqual(estorno);
      expect(await movimentacoesNa(cena.empresa)).toBe(antes);
    }
  });
});

describe('D97: desfazer importação com linha conciliada', () => {
  it('37 e 38: uma de três basta para recusar e tirar a ação; desfeita a conciliação, volta', async () => {
    const [linha = ''] = await linhas(cena, -1_000n, -2_000n, -3_000n);
    const criada = await conciliarOk(cena, { linhas: [linha], movs: [await avulsa(cena, -1_000n)] });
    const { id } = await importacaoDa(linha);
    const permitidas = async (acoesPermitidas: string[]): Promise<void> => {
      expect((await ver(cena, id)).body).toMatchObject({ dados: { acoesPermitidas } });
    };
    await permitidas([]);
    expect(await recusadoSemGravar(cena, async () => desfazerImportacao(cena, linha))).toMatchObject({
      status: 422,
      codigo: 'importacao_com_conciliacao',
    });

    await desfazerConciliacao(cena, criada.id);
    await permitidas(['desfazer']);
    const desfeita = await desfazerImportacao(cena, linha);
    expect(desfeita.status, JSON.stringify(desfeita.body)).toBe(200);
    expect(desfeita.body).toMatchObject({ dados: { linhasAnuladas: 3, acoesPermitidas: [] } });
  });
});

describe('corridas na conta', () => {
  type Acao = () => Promise<Response>;
  const emFila = async (primeira: Acao, segunda: Acao, contaId = cena.contaId): Promise<Response[]> =>
    emOrdem(travaDaConta(contaId), primeira, segunda);

  it('39: a mesma linha com movimentações diferentes: uma concilia, a outra recebe 409', async () => {
    const doExtrato = await linhas(cena, -5_000n);
    const [uma, outra] = [await avulsa(cena, -5_000n), await avulsa(cena, -5_000n)];
    const respostas = await emFila(
      async () => conciliar(cena, { linhas: doExtrato, movs: [uma] }),
      async () => conciliar(cena, { linhas: doExtrato, movs: [outra] }),
    );
    expect(respostas.map(resumo)).toEqual(['201', '409 linha_ja_conciliada']);
    expect(await ativasNa(cena.empresa)).toBe(1);
  });

  it('39: soltas, várias ao mesmo tempo', async () => {
    const doExtrato = await linhas(cena, -5_000n);
    const movs = [];
    for (let i = 0; i < 4; i += 1) movs.push(await avulsa(cena, -5_000n));
    const respostas = await Promise.all(
      movs.map(async (mov) => conciliar(cena, { linhas: doExtrato, movs: [mov] })),
    );
    expect(respostas.map(resumo).sort()).toEqual([
      '201',
      ...Array<string>(3).fill('409 linha_ja_conciliada'),
    ]);
    expect(await ativasNa(cena.empresa)).toBe(1);
  });

  interface Disputa {
    readonly conciliar: Acao;
    readonly estornar: Acao;
    readonly contaId: string;
  }

  const daBaixa = async (): Promise<Disputa> => {
    const id = await pagamento(cena, 4_000n);
    const doExtrato = await linhas(cena, -4_000n);
    return {
      conciliar: async () => conciliar(cena, { linhas: doExtrato, movs: [id] }),
      estornar: async () => pedirEstorno(cena, { id }),
      contaId: cena.contaId,
    };
  };
  /** Concilia a entrada, na conta B, e estorna pela saída, na A. */
  const daTransferencia = async (): Promise<Disputa> => {
    const { outraContaId: contaId } = cena;
    const { saida, entrada } = await transferirOk(cena);
    const doExtrato = await noExtrato(cena, [{ centavos: 150_000n }], contaId);
    return {
      conciliar: async () => conciliar(cena, { linhas: doExtrato, movs: [entrada.id], contaId }),
      estornar: async () => pedirEstorno(cena, { id: saida.id }),
      contaId,
    };
  };

  it.each([
    ['baixa', daBaixa],
    ['transferência', daTransferencia],
  ])('40: conciliar e estornar a mesma %s, nas duas ordens', async (_caso, nova) => {
    const antes = await nova();
    const conciliaAntes = await emFila(antes.conciliar, antes.estornar, antes.contaId);
    expect(conciliaAntes.map(resumo)).toEqual(['201', '422 movimentacao_conciliada']);
    const depois = await nova();
    const estornaAntes = await emFila(depois.estornar, depois.conciliar, depois.contaId);
    expect(estornaAntes.map(resumo)).toEqual(['201', '201']);
    for (let i = 0; i < 3; i += 1) {
      const solta = await nova();
      const [conciliou, estornou] = await Promise.all([solta.conciliar(), solta.estornar()]);
      expect(resumo(conciliou)).toBe('201');
      expect(['201', '422 movimentacao_conciliada']).toContain(resumo(estornou));
    }
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('41: conciliar e desfazer a importação da linha: só um vence, nas duas ordens', async () => {
    const novas = async (): Promise<{ readonly concilia: Acao; readonly desfaz: Acao }> => {
      const [linha = ''] = await linhas(cena, -3_300n);
      const mov = await avulsa(cena, -3_300n);
      return {
        concilia: async () => conciliar(cena, { linhas: [linha], movs: [mov] }),
        desfaz: async () => desfazerImportacao(cena, linha),
      };
    };
    const uma = await novas();
    const conciliaAntes = await emFila(uma.concilia, uma.desfaz);
    expect(conciliaAntes.map(resumo)).toEqual(['201', '422 importacao_com_conciliacao']);
    const outra = await novas();
    const desfazAntes = await emFila(outra.desfaz, outra.concilia);
    expect(desfazAntes.map(resumo)).toEqual(['200', '422 extrato_linha_anulada']);
    expect(await ativasNa(cena.empresa)).toBe(1);
  });
});
