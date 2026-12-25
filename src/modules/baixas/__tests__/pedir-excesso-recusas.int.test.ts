// S6.4e3 (QA) · cada recusa de POST /titulos/:id/baixas/excesso, sem gravar nada (RN-03, RN-09, RN-13): as da
// baixa, com os mesmos detalhes, e a do teto que não cabe em numeric(15,2).
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { cancelarTitulo, levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { encerrarTudo, entrar, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { aprovar, pedidoRecusado, pedirOk } from './apoio-do-pedido-de-excesso.js';
import { corpoDe, naVersaoAtual, novaSala, pagarNa, type Sala, t2 } from './apoio-do-teto.js';
import {
  comParcelaCancelada,
  novaConta,
  novoTitulo,
  PARCELA_T,
  recusada,
  type RecusaDaBaixa,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();
let sala: Sala;

beforeEach(async () => {
  sala = await novaSala(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Encargos acima de qualquer limite: sem outra recusa antes, o pedido abriria. */
const COM_EXCESSO = corpoDe(100_000n, 6_000n);
const NAO_ENCONTRADO = { status: 404, codigo: 'nao_encontrado' };

/** O pedido e a baixa recusam igual, sem gravar. */
async function recusadoComoABaixa(titulo: TituloDaCena, corpo: object): Promise<RecusaDaBaixa> {
  const recusa = await pedidoRecusado(sala, { titulo, corpo });
  expect(await recusada(sala, { titulo, corpo })).toEqual(recusa);
  return recusa;
}

describe('As recusas da baixa', () => {
  it('título: inexistente, de outra empresa e versão velha', async () => {
    const [outra, titulo] = [await novaSala(app), await novoTitulo(sala)];
    for (const tituloId of [novoUuidV7(), (await novoTitulo(outra)).tituloId]) {
      expect(await recusadoComoABaixa({ ...titulo, tituloId }, COM_EXCESSO)).toMatchObject(NAO_ENCONTRADO);
    }
    const velha = await recusadoComoABaixa({ ...titulo, versao: 1 }, COM_EXCESSO);
    expect(velha).toEqual({ status: 409, codigo: 'estado_alterado', detalhes: { versao: 2 } });
  });

  it('RN-09: aguardando, rejeitado, liquidado e cancelado', async () => {
    for (const status of ['aguardando_aprovacao', 'rejeitado']) {
      const titulo = await novoTitulo(sala, { aprovado: false });
      await levarTituloA(titulo.tituloId, status);
      const recusa = await recusadoComoABaixa({ ...titulo, versao: 2 }, COM_EXCESSO);
      expect(recusa).toEqual({ status: 422, codigo: 'aprovacao_pendente', detalhes: { status } });
    }
    const liquidado = await pagarNa(sala, await novoTitulo(sala), corpoDe(100_000n, 0n));
    const cancelado = await novoTitulo(sala, { aprovado: false });
    await cancelarTitulo(cancelado.tituloId);
    const fins = [
      await recusadoComoABaixa(liquidado, COM_EXCESSO),
      await recusadoComoABaixa(cancelado, COM_EXCESSO),
    ];
    const invalida = { status: 409, codigo: 'transicao_invalida' };
    expect(fins).toMatchObject([invalida, invalida]);
  });

  it('parcela: de outro título, cancelada e liquidada', async () => {
    const titulo = await novoTitulo(sala, { total: '2000.00', parcelas: [PARCELA_T, PARCELA_T] });
    const [parcelaId] = (await novoTitulo(sala)).parcelas;
    const daParcela = { ...NAO_ENCONTRADO, detalhes: { recurso: 'Parcela' } };
    expect(await recusadoComoABaixa(titulo, { ...COM_EXCESSO, parcelaId })).toMatchObject(daParcela);
    expect(await recusadoComoABaixa(await comParcelaCancelada(sala), COM_EXCESSO)).toMatchObject(daParcela);
    const pago = await pagarNa(sala, titulo, corpoDe(100_000n, 0n));
    expect(await recusadoComoABaixa(pago, COM_EXCESSO)).toMatchObject({
      status: 422,
      codigo: 'parcela_liquidada',
    });
  });

  it('RN-03, RN-13: data futura, sem principal, desconto demais e acima do saldo', async () => {
    const amanha = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA', {
      timeZone: 'America/Sao_Paulo',
    });
    const titulo = await novoTitulo(sala);
    const casos: readonly (readonly [object, string])[] = [
      [{ ...COM_EXCESSO, dataEfetiva: amanha }, 'data_efetiva_futura'],
      [corpoDe(0n, 6_000n), 'baixa_sem_principal'],
      [{ ...corpoDe(0n, 6_000n), desconto: '9.00' }, 'desconto_acima_do_principal'],
      [corpoDe(100_001n, 6_000n), 'baixa_acima_do_saldo'],
    ];
    for (const [corpo, codigo] of casos) {
      expect(await recusadoComoABaixa(titulo, corpo)).toMatchObject({ status: 422, codigo });
    }
  });

  it('conta: inexistente, de outra empresa, inativa e antes do corte', async () => {
    const [outra, titulo] = [await novaSala(app), await novoTitulo(sala)];
    const inativa = await inserirConta({ organizacaoId: sala.empresa, ativo: false });
    const casos: readonly (readonly [object, string])[] = [
      [{ contaId: novoUuidV7() }, 'conta_inexistente'],
      [{ contaId: outra.contaId }, 'conta_inexistente'],
      [{ contaId: inativa }, 'conta_inativa'],
      [{ dataEfetiva: '2025-12-31' }, 'movimentacao_antes_do_corte'],
    ];
    for (const [extra, codigo] of casos) {
      const recusa = await recusadoComoABaixa(titulo, { ...COM_EXCESSO, ...extra });
      expect(recusa).toMatchObject({ status: 422, codigo });
    }
  });
});

describe('Só do pedido', () => {
  it('S6.5: título a receber → 422 titulo_nao_e_a_pagar, depois da versão e antes do status', async () => {
    const titulo = await novoTitulo(sala, { tipo: 'receber', aprovado: false });
    const recusa = { status: 422, codigo: 'titulo_nao_e_a_pagar' };
    expect(await pedidoRecusado(sala, { titulo, corpo: COM_EXCESSO })).toMatchObject(recusa);
    await cancelarTitulo(titulo.tituloId);
    const velha = { titulo: { ...titulo, versao: 9 }, corpo: COM_EXCESSO };
    expect(await pedidoRecusado(sala, velha)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    const cancelado = { titulo: await naVersaoAtual(titulo), corpo: COM_EXCESSO };
    expect(await pedidoRecusado(sala, cancelado)).toMatchObject(recusa);
  });

  it('400: descricao, teto e campos a mais; formatos errados', async () => {
    const titulo = await novoTitulo(sala);
    const casos: readonly (readonly [object, string])[] = [
      [{ descricao: 'Boleto pago com atraso' }, ''],
      [{ teto: '60.00' }, ''],
      [{ organizacaoId: novoUuidV7() }, ''],
      [{ solicitantes: [] }, ''],
      [{ valorPago: 1060 }, 'valorPago'],
      [{ multa: '-1.00' }, 'multa'],
      [{ dataEfetiva: '2026-02-30' }, 'dataEfetiva'],
      [{ versao: undefined }, 'versao'],
    ];
    for (const [extra, caminho] of casos) {
      expect(await pedidoRecusado(sala, { titulo, corpo: { ...COM_EXCESSO, ...extra } })).toMatchObject({
        status: 400,
        codigo: 'validacao',
        detalhes: { campos: [{ caminho }] },
      });
    }
  });

  it('o teto acumulado passa de numeric(15,2) → 422 teto_fora_do_limite; no limite, abre', async () => {
    const contaId = await novaConta(sala.empresa, '9999999999999.99');
    const titulo = await t2(sala);
    const quase = { titulo, corpo: { valorPago: '9999999999999.99', juros: '9999999999998.99', contaId } };
    const { solicitacao } = await pedirOk(sala, quase);
    const daAprovadora = await entrar(app, sala.aprovadora.email);
    statusDe(await aprovar(sala, { id: solicitacao.id, por: daAprovadora }), 200);
    const parcial = await pagarNa(sala, titulo, quase.corpo);

    const cabe = { titulo: parcial, corpo: { valorPago: '2.00', juros: '1.00' } };
    const naoCabe = { titulo: parcial, corpo: { valorPago: '2.01', juros: '1.01' } };
    const recusa = { status: 422, codigo: 'teto_fora_do_limite' };
    expect(await pedidoRecusado(sala, naoCabe)).toMatchObject(recusa);
    expect((await pedirOk(sala, cabe)).solicitacao.teto).toBe('9999999999999.99');
    // Com o pendente já trocado na transação, a recusa o deixa como estava.
    expect(await pedidoRecusado(sala, naoCabe)).toMatchObject(recusa);
  });
});
