// S6.8c · POST /transferencias pela rota: cenários 1 a 4 do parecer, o estorno pela rota do que ela criou, a
// ordem das recusas, a repetição pela chave, quem pode, outra empresa e a auditoria.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarAssinatura, encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { linhasNa } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { FANTASMA, semGravar } from '../../baixas/__tests__/apoio-do-comprovante.js';
import { estornarOk, incoerenciasNa } from '../../baixas/__tests__/apoio-do-estorno.js';
import { novoMembro } from '../../baixas/__tests__/apoio-do-pedido-de-excesso.js';
import { novaConta, vencerReserva } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import {
  auditoriasNa,
  comCorte,
  DIA,
  novaCena,
  saldos,
  transferenciaRecusada,
  transferidaDe,
  transferir,
  transferirOk,
} from './apoio-das-avulsas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('transferir', () => {
  it('1 (C-02): os dois saldos andam, a soma fica, sem classificação e com uma auditoria', async () => {
    const cena = await novaCena(app);
    const { contaId, outraContaId, empresa, usuarioId } = cena;
    const { parId, saida, entrada, ...resto } = await transferirOk(cena);

    expect([saida.contaId, entrada.contaId]).toEqual([contaId, outraContaId]);
    const descricao = 'Transferência entre contas';
    const comum = { valor: '1500.00', dataEfetiva: DIA, descricao };
    expect(resto).toEqual({ ...comum, acoesPermitidas: ['estornar'] });
    expect(await saldos(cena)).toEqual([850_000n, 200_000n]);
    const linhas = await linhasNa(empresa);
    expect(linhas.map(({ id, tipo, par }) => [id, tipo, par])).toEqual([
      [saida.id, 'transferencia', parId],
      [entrada.id, 'transferencia', parId],
    ]);
    const { rows } = await dono.query('select 1 from movimentacao_classificacoes where organizacao_id = $1', [
      empresa,
    ]);
    expect(rows).toEqual([]);
    const pernas = [
      { movimentacaoId: saida.id, contaId, sentido: 'saida' },
      { movimentacaoId: entrada.id, contaId: outraContaId, sentido: 'entrada' },
    ];
    const daCriacao = { acao: 'movimentacao.transferir', entidade: saida.id, usuario: usuarioId };
    expect(await auditoriasNa(empresa)).toEqual([{ ...daCriacao, depois: { ...comum, parId, pernas } }]);
  });

  it('4 (D74 g): a conta fica negativa; com a descrição do pedido', async () => {
    const cena = await novaCena(app);
    const inversa = { contaOrigemId: cena.outraContaId, contaDestinoId: cena.contaId };
    const { descricao } = await transferirOk(cena, { ...inversa, valor: '800.00', descricao: ' Reforço ' });
    expect(descricao).toBe('Reforço');
    expect(await saldos(cena)).toEqual([1_080_000n, -30_000n]);
  });

  it.each(['saida', 'entrada'] as const)('6: estornada pela rota, pela perna de %s', async (perna) => {
    const cena = await novaCena(app);
    const criada = await transferirOk(cena);
    const { estorno, estornoDaOutraPerna } = await estornarOk(cena, criada[perna].id);
    const outra = perna === 'saida' ? criada.entrada : criada.saida;
    expect([estorno.estornoDeId, estornoDaOutraPerna?.estornoDeId]).toEqual([criada[perna].id, outra.id]);
    expect(await saldos(cena)).toEqual([1_000_000n, 50_000n]);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });
});

describe('recusas', () => {
  it('2, 3 e a ordem: data, mesma conta, origem e depois destino', async () => {
    const cena = await novaCena(app);
    const { contaId, outraContaId } = cena;
    const mesma = { contaDestinoId: contaId };
    const futura = await transferenciaRecusada(cena, { ...mesma, dataEfetiva: '2099-01-01' });
    expect(futura).toMatchObject({ status: 422, codigo: 'data_efetiva_futura' });
    expect(await transferenciaRecusada(cena, mesma)).toMatchObject({ codigo: 'transferencia_mesma_conta' });

    await comCorte(outraContaId, '2026-12-10');
    const doCorte = { status: 422, codigo: 'movimentacao_antes_do_corte' };
    const antes = await transferenciaRecusada(cena, { valor: '100.00', dataEfetiva: '2026-12-05' });
    const detalhes = { contaId: outraContaId, dataSaldoInicial: '2026-12-10' };
    expect(antes).toEqual({ ...doCorte, detalhes });

    const fantasma = { contaOrigemId: FANTASMA, dataEfetiva: '2026-12-05' };
    const daOrigem = { codigo: 'conta_inexistente', detalhes: { contaId: FANTASMA } };
    expect(await transferenciaRecusada(cena, fantasma)).toMatchObject(daOrigem);
    const inativa = await novaConta(cena.empresa, '0.00', false);
    const doDestino = { status: 422, codigo: 'conta_inativa', detalhes: { contaId: inativa } };
    expect(await transferenciaRecusada(cena, { contaDestinoId: inativa })).toEqual(doDestino);
  });

  it('conta de outra empresa, em qualquer ponta → 422 conta_inexistente, e lá nada muda', async () => {
    const [cena, outra] = [await novaCena(app), await novaCena(app)];
    const contaId = outra.contaId;
    const recusa = { status: 422, codigo: 'conta_inexistente', detalhes: { contaId } };
    expect(await transferenciaRecusada(cena, { contaOrigemId: contaId })).toEqual(recusa);
    expect(await transferenciaRecusada(cena, { contaDestinoId: contaId })).toEqual(recusa);
    expect(await saldos(outra)).toEqual([1_000_000n, 50_000n]);
  });

  it('saldo que não cabe no destino → 422, e a origem não anda', async () => {
    const cena = await novaCena(app);
    const contaDestinoId = await novaConta(cena.empresa, '9999999999999.99');
    const recusa = { status: 422, codigo: 'saldo_fora_do_limite' };
    expect(await transferenciaRecusada(cena, { contaDestinoId, valor: '0.01' })).toMatchObject(recusa);
  });

  it('20: corpo inválido → 400', async () => {
    const cena = await novaCena(app);
    const casos = [{ valor: '0.00' }, { valor: '-1.00' }, { valor: 10 }, { categoriaId: FANTASMA }];
    for (const corpo of [...casos, { descricao: ' ' }, { dataEfetiva: '2026-02-30' }]) {
      expect(await transferenciaRecusada(cena, corpo)).toMatchObject({ status: 400, codigo: 'validacao' });
    }
  });
});

describe('quem pode', () => {
  it('sem bancario.movimentar → 403; sem baixas.estornar transfere, mas sem a ação; sem módulo → 403', async () => {
    const cena = await novaCena(app);
    const permissao = 'bancario.movimentar';
    const { sessao: semPermissao } = await novoMembro(cena, { negadas: [permissao] });
    const negado = { status: 403, codigo: 'sem_permissao', detalhes: { permissao } };
    expect(await transferenciaRecusada(cena, {}, { sessao: semPermissao })).toEqual(negado);

    const { sessao } = await novoMembro(cena, { papel: 'financeiro', negadas: ['baixas.estornar'] });
    expect(transferidaDe(await transferir(cena, {}, { sessao })).acoesPermitidas).toEqual([]);

    await encerrarAssinatura(cena.assinaturaId);
    const desligado = { status: 403, codigo: 'modulo_inativo', detalhes: { modulo: 'bancario' } };
    expect(await transferenciaRecusada(cena)).toEqual(desligado);
    expect(await transferenciaRecusada(cena, {}, { sessao: semPermissao })).toEqual(desligado);
  });

  it.each(['/transferencias', '/movimentacoes'])('%s sem Idempotency-Key → 400', async (caminho) => {
    const cena = await novaCena(app);
    const recusa = await semGravar(cena, async () =>
      request(app)
        .post(`/api/v1${caminho}`)
        .set('Cookie', `sid=${cena.sessao.sid}`)
        .set('X-CSRF-Token', cena.sessao.csrf)
        .send({}),
    );
    expect(recusa).toMatchObject({ status: 400, codigo: 'idempotency_key_obrigatoria' });
  });
});

it('a mesma chave, depois de 48 h: igual volta, diferente → 409, estornada → 409', async () => {
  const cena = await novaCena(app);
  const chave = novaChave('transferencia');
  const primeira = transferidaDe(await transferir(cena, {}, { chave }));
  await vencerReserva(chave);
  expect(transferidaDe(await transferir(cena, {}, { chave }))).toEqual(primeira);

  const inversa = { contaOrigemId: cena.outraContaId, contaDestinoId: cena.contaId };
  const mudancas = [{ valor: '1500.01' }, { dataEfetiva: '2026-12-21' }, { descricao: 'Outra' }, inversa];
  for (const mudanca of mudancas) {
    await vencerReserva(chave);
    const recusa = { status: 409, codigo: 'idempotencia_conflito' };
    expect(await transferenciaRecusada(cena, mudanca, { chave })).toMatchObject(recusa);
  }
  await estornarOk(cena, primeira.entrada.id);
  await vencerReserva(chave);
  const detalhes = { movimentacaoId: primeira.saida.id };
  const estornada = { status: 409, codigo: 'movimentacao_estornada', detalhes };
  expect(await transferenciaRecusada(cena, {}, { chave })).toEqual(estornada);
  // Ainda na reserva, a resposta guardada é a da última tentativa.
  expect(erroDe(await transferir(cena, {}, { chave })).codigo).toBe('movimentacao_estornada');
  expect(await linhasNa(cena.empresa)).toHaveLength(4);
  expect(await saldos(cena)).toEqual([1_000_000n, 50_000n]);
});
