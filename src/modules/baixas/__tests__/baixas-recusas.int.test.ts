// S6.4b · cada recusa de POST /titulos/:id/baixas, a ordem delas, permissões e isolamento entre empresas.
import { afterAll, describe, expect, it } from 'vitest';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { dono, encerrarPools, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { cancelarTitulo, levarTituloA } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { encerrarTudo, entrar, erroDe } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro, type OpcoesDoMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  cenaDePagamento,
  comParcelaCancelada,
  depoisDe,
  gravadoNa,
  novaConta,
  novoTitulo,
  pagar,
  pagarOk,
  PARCELA_T,
  recusada,
  registradaDe,
} from './cenario-da-rota-de-baixas.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const INTEGRAL = { valorPago: '1000.00' };
/** Encargos acima do limite: a recusa da D69, se nada vier antes. */
const COM_EXCESSO = { valorPago: '1060.00', juros: '60.00' };

describe('título e parcela', () => {
  it('404: título inexistente ou de outra empresa, e parcela de outro título ou cancelada', async () => {
    const [cena, outra] = [await cenaDePagamento(), await cenaDePagamento()];
    const naoEncontrado = { status: 404, codigo: 'nao_encontrado' };
    const titulo = await novoTitulo(cena);
    const inexistente = { ...titulo, tituloId: novoUuidV7() };
    expect(await recusada(cena, { titulo: inexistente, corpo: INTEGRAL })).toMatchObject(naoEncontrado);
    const deOutra = { titulo: await novoTitulo(outra), corpo: INTEGRAL };
    const antes = await gravadoNa(outra);
    expect(await recusada(cena, deOutra)).toMatchObject(naoEncontrado);
    expect(await gravadoNa(outra)).toEqual(antes);
    const [parcelaId] = (await novoTitulo(cena)).parcelas;
    const alheia = { titulo, corpo: { ...INTEGRAL, parcelaId } };
    expect(await recusada(cena, alheia)).toMatchObject({
      ...naoEncontrado,
      detalhes: { recurso: 'Parcela' },
    });
  });

  it('404: parcela cancelada pela edição', async () => {
    const cena = await cenaDePagamento();
    const titulo = await comParcelaCancelada(cena);
    expect(await recusada(cena, { titulo, corpo: INTEGRAL })).toMatchObject({
      status: 404,
      detalhes: { recurso: 'Parcela' },
    });
  });

  it('409 estado_alterado: versão velha, antes de olhar o resto', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena, { tipo: 'receber', aprovado: false });
    expect(await recusada(cena, { titulo: { ...titulo, versao: 9 }, corpo: INTEGRAL })).toEqual({
      status: 409,
      codigo: 'estado_alterado',
      detalhes: { versao: 1 },
    });
  });

  it('422 titulo_nao_e_a_pagar (até a S6.5)', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena, { tipo: 'receber', aprovado: false });
    const recusa = await recusada(cena, { titulo, corpo: INTEGRAL });
    expect(recusa).toMatchObject({ status: 422, codigo: 'titulo_nao_e_a_pagar' });
  });

  it.each(['aguardando_aprovacao', 'rejeitado'])(
    'RN-09: título %s → 422 aprovacao_pendente',
    async (status) => {
      const cena = await cenaDePagamento();
      const titulo = await novoTitulo(cena, { aprovado: false });
      await levarTituloA(titulo.tituloId, status);
      const recusa = await recusada(cena, { titulo: { ...titulo, versao: 2 }, corpo: INTEGRAL });
      expect(recusa).toEqual({ status: 422, codigo: 'aprovacao_pendente', detalhes: { status } });
    },
  );

  it('409 transicao_invalida: título liquidado ou cancelado', async () => {
    const cena = await cenaDePagamento();
    const pago = await novoTitulo(cena);
    const liquidado = depoisDe(pago, await pagarOk(cena, pago, INTEGRAL));
    const cancelado = await novoTitulo(cena, { aprovado: false });
    await cancelarTitulo(cancelado.tituloId);
    const invalida = { status: 409, codigo: 'transicao_invalida' };
    expect(await recusada(cena, { titulo: liquidado, corpo: INTEGRAL })).toMatchObject({
      ...invalida,
      detalhes: { de: 'liquidado' },
    });
    expect(await recusada(cena, { titulo: cancelado, corpo: INTEGRAL })).toMatchObject({
      ...invalida,
      detalhes: { de: 'cancelado' },
    });
  });

  it('422 parcela_liquidada, com outra parcela em aberto', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena, { total: '2000.00', parcelas: [PARCELA_T, PARCELA_T] });
    const depois = depoisDe(titulo, await pagarOk(cena, titulo, INTEGRAL));
    expect(await recusada(cena, { titulo: depois, corpo: INTEGRAL })).toMatchObject({
      status: 422,
      codigo: 'parcela_liquidada',
    });
  });
});

describe('valores e data (RN-03, RN-13)', () => {
  const amanha = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA', {
    timeZone: 'America/Sao_Paulo',
  });

  it.each<[string, object, object]>([
    ['data de amanhã', { ...INTEGRAL, dataEfetiva: amanha }, { codigo: 'data_efetiva_futura' }],
    ['R3: só encargos', { valorPago: '23.33', multa: '23.33' }, { codigo: 'baixa_sem_principal' }],
    [
      'desconto igual ao principal',
      { valorPago: '1.00', juros: '1.00', desconto: '9.00' },
      { codigo: 'desconto_acima_do_principal' },
    ],
    [
      'R2: encargo pago sem informar',
      { valorPago: '1023.33' },
      { codigo: 'baixa_acima_do_saldo', detalhes: { saldo: '1000.00' } },
    ],
  ])('%s → 422', async (_caso, corpo, esperado) => {
    const cena = await cenaDePagamento();
    const recusa = await recusada(cena, { titulo: await novoTitulo(cena), corpo });
    expect(recusa).toMatchObject({ status: 422, ...esperado });
  });

  it('R1: 1 centavo acima do saldo da parcela parcial', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const depois = depoisDe(titulo, await pagarOk(cena, titulo, { valorPago: '400.00' }));
    expect(await recusada(cena, { titulo: depois, corpo: { valorPago: '600.01' } })).toEqual({
      status: 422,
      codigo: 'baixa_acima_do_saldo',
      detalhes: { saldo: '600.00' },
    });
    await pagarOk(cena, depois, { valorPago: '600.00' });
  });
});

describe('conta: as recusas dela vêm antes de baixa_acima_do_aprovado', () => {
  it('inexistente, de outra empresa, inativa (R4) e antes do corte', async () => {
    const [cena, outra] = [await cenaDePagamento(), await cenaDePagamento()];
    const titulo = await novoTitulo(cena);
    const pagarDe = async (contaId: string, extra: object = {}): Promise<object> =>
      recusada(cena, { titulo, corpo: { ...COM_EXCESSO, contaId, ...extra } });
    for (const contaId of [novoUuidV7(), outra.contaId]) {
      const inexistente = { status: 422, codigo: 'conta_inexistente', detalhes: { contaId } };
      expect(await pagarDe(contaId)).toEqual(inexistente);
    }
    const contaId = await inserirConta({ organizacaoId: cena.empresa, ativo: false });
    expect(await pagarDe(contaId)).toEqual({ status: 422, codigo: 'conta_inativa', detalhes: { contaId } });
    expect(await pagarDe(cena.contaId, { dataEfetiva: '2025-12-31' })).toEqual({
      status: 422,
      codigo: 'movimentacao_antes_do_corte',
      detalhes: { dataSaldoInicial: '2026-01-01' },
    });
    expect(await pagarDe(cena.contaId)).toMatchObject({ status: 422, codigo: 'baixa_acima_do_aprovado' });
  });

  it('saldo_fora_do_limite é a única depois do limite', async () => {
    const cena = await cenaDePagamento();
    const contaId = await novaConta(cena.empresa, '-9999999999999.99');
    const titulo = await novoTitulo(cena);
    const comExcesso = { titulo, corpo: { ...COM_EXCESSO, contaId } };
    expect(await recusada(cena, comExcesso)).toMatchObject({ codigo: 'baixa_acima_do_aprovado' });
    const semCaber = { titulo, corpo: { ...INTEGRAL, contaId } };
    expect(await recusada(cena, semCaber)).toMatchObject({ status: 422, codigo: 'saldo_fora_do_limite' });
  });
});

describe('categoria do encargo que falta: defeito nosso', () => {
  it('500, nada gravado, e a chave fica livre para repetir', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const corpo = { ...INTEGRAL, valorPago: '1010.00', juros: '10.00' };
    const chave = novaChave('baixas');
    const { rows } = await dono.query<{ id: string }>(
      `update categorias set funcao = null where organizacao_id = $1 and funcao = 'juros_pagos' returning id`,
      [cena.empresa],
    );
    expect(await recusada(cena, { titulo, corpo }, { chave })).toMatchObject({
      status: 500,
      codigo: 'erro_interno',
    });
    await dono.query(`update categorias set funcao = 'juros_pagos' where id = $1`, [rows[0]?.id]);
    registradaDe(await pagar(cena, { titulo, corpo }, { chave }));
  });
});

describe('entrada', () => {
  it.each<[string, object, string]>([
    ['campo a mais', { organizacaoId: novoUuidV7() }, ''],
    ['valor pago zero', { valorPago: '0.00' }, 'valorPago'],
    ['valor em número', { valorPago: 1000 }, 'valorPago'],
    ['multa com sinal', { multa: '-1.00' }, 'multa'],
    ['três casas', { juros: '1.001' }, 'juros'],
    ['data que não existe', { dataEfetiva: '2026-02-30' }, 'dataEfetiva'],
    ['sem versão', { versao: undefined }, 'versao'],
    ['descrição vazia', { descricao: ' ' }, 'descricao'],
  ])('400: %s', async (_caso, extra, caminho) => {
    const cena = await cenaDePagamento();
    const alvo = { titulo: await novoTitulo(cena), corpo: { ...INTEGRAL, ...extra } };
    expect(await recusada(cena, alvo)).toMatchObject({
      status: 400,
      codigo: 'validacao',
      detalhes: { campos: [{ caminho }] },
    });
  });

  it('400 sem Idempotency-Key válida e 403 sem CSRF', async () => {
    const cena = await cenaDePagamento();
    const alvo = { titulo: await novoTitulo(cena), corpo: INTEGRAL };
    expect(await recusada(cena, alvo, { chave: 'curta' })).toMatchObject({
      status: 400,
      codigo: 'idempotency_key_obrigatoria',
    });
    const sessao = { ...cena.sessao, csrf: 'outro' };
    expect(await recusada(cena, alvo, { sessao })).toMatchObject({ status: 403, codigo: 'csrf_invalido' });
  });
});

describe('permissões', () => {
  it.each<[string, OpcoesDoMembro]>([
    ['operador', { papel: 'operador' }],
    ['aprovador', { papel: 'aprovador' }],
    ['leitura', { papel: 'leitura' }],
    ['financeiro sem baixas.registrar', { papel: 'financeiro', negadas: ['baixas.registrar'] }],
    ['financeiro sem titulos.ver', { papel: 'financeiro', negadas: ['titulos.ver'] }],
  ])('403 sem_permissao: %s', async (_caso, opcoes) => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const sessao = await entrar(cena.app, (await criarMembro(cena.empresa, opcoes)).email);
    const resposta = await pagar(cena, { titulo, corpo: INTEGRAL }, { sessao });
    expect([resposta.status, erroDe(resposta).codigo]).toEqual([403, 'sem_permissao']);
  });

  it('o financeiro paga', async () => {
    const cena = await cenaDePagamento({ papel: 'financeiro' });
    await pagarOk(cena, await novoTitulo(cena), INTEGRAL);
  });
});
