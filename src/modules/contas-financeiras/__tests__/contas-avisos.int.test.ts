// S6.F4 (D88) · conta nova avisa os outros administradores, pelo outbox e pelo destino do worker.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { cenario, criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { avisadosEm, eventosDeConta } from './apoio-de-avisos-da-conta.js';
import { agir, alterar, BANCO, CAIXA, criada, criar } from './cenario-de-contas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('conta nova', () => {
  it('criada pelo financeiro: cada administrador, inclusive o suspenso, uma vez; só o nome', async () => {
    const { empresa, ator, sessao } = await cenario(app, {
      papel: 'financeiro',
      extras: ['cadastros.gerenciar'],
    });
    const ana = await criarMembro(empresa, { papel: 'admin_empresa' });
    const bia = await criarMembro(empresa, { papel: 'admin_empresa', status: 'suspenso' });
    const operador = await criarMembro(empresa, { papel: 'operador' });
    const { id: contaId } = await criada(app, sessao, { ...BANCO, nome: 'Caixa obra' });

    const eventos = await eventosDeConta(empresa);
    const evento = { tipo: 'conta.criada', agregadoTipo: 'conta', agregadoId: contaId };
    expect(eventos).toMatchObject([{ ...evento, payload: { autorId: ator.usuarioId } }]);
    const todos = [ana, bia, operador, ator].map(({ usuarioId }) => usuarioId);
    await avisadosEm(empresa, todos);
    const recebidas = await avisadosEm(empresa, todos);

    const aviso = {
      organizacaoId: empresa,
      tipo: 'conta_criada',
      titulo: 'Conta nova: "Caixa obra"',
      corpo: 'Se você não esperava, confira a conta e o extrato dela.',
      dados: { contaId, deduplicacao: contaId },
    };
    const porPessoa = new Map(recebidas.map(({ usuarioId, ...resto }) => [usuarioId, resto]));
    expect(recebidas).toHaveLength(2);
    expect(porPessoa).toEqual(new Map([ana, bia].map(({ usuarioId }) => [usuarioId, aviso])));
  });

  it('criada por um administrador: só o outro; sozinho, ninguém', async () => {
    const { empresa, ator, sessao } = await cenario(app);
    await criada(app, sessao);
    expect(await avisadosEm(empresa, [ator.usuarioId])).toEqual([]);

    const outra = await cenario(app);
    const { usuarioId } = await criarMembro(outra.empresa, { papel: 'admin_empresa' });
    await criada(app, outra.sessao);
    const recebidas = await avisadosEm(outra.empresa, [outra.ator.usuarioId, usuarioId]);
    expect(recebidas.map((recebida) => recebida.usuarioId)).toEqual([usuarioId]);
  });

  it('recusada não avisa; alterar, desativar e ativar também não', async () => {
    const { empresa, sessao } = await cenario(app);
    const { id } = await criada(app, sessao);
    expect((await criar(app, sessao, CAIXA)).status).toBe(409);
    expect((await criar(app, sessao, { ...CAIXA, nome: 'X', dataSaldoInicial: '2099-01-01' })).status).toBe(
      422,
    );
    expect((await alterar(app, sessao, id).send({ versao: 1, nome: 'Outro nome' })).status).toBe(200);
    expect((await agir(app, sessao, { id, acao: 'desativar', versao: 2 })).status).toBe(200);
    expect((await agir(app, sessao, { id, acao: 'ativar', versao: 3 })).status).toBe(200);
    expect(await eventosDeConta(empresa)).toHaveLength(1);
  });
});
