// S6.F4 (D88) · bordas dos avisos de conta: quem é administrador na hora da entrega, a empresa do evento, o
// nome que o usuário digitou e o que nunca sai (valor, banco, agência e conta) em aviso, outbox e log.
import { afterAll, describe, expect, it } from 'vitest';
import { App } from '../../../app.js';
import { montarAvulsas } from '../../../composicao/avulsas.js';
import { montarDestinosDeConta } from '../../../composicao/avisos-de-conta.js';
import { Env } from '../../../config/env.js';
import { montarContainer } from '../../../container.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { criarLogger } from '../../../infra/logger.js';
import { LogRastreador } from '../../../infra/observabilidade/log-rastreador.js';
import { DespachanteDoOutbox } from '../../../infra/outbox/despachante-do-outbox.js';
import { DestinoPorTipo } from '../../../infra/outbox/destino-por-tipo.js';
import { DestinoNoLog } from '../../../infra/outbox/destino-no-log.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { assinar, banco, encerrarTudo, SEGREDO_COOKIE } from '../../auth/__tests__/cenario-de-auth.js';
import { postarEm } from '../../baixas/__tests__/apoio-do-teto.js';
import { novaConta } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { cenario, criarMembro, gravarVinculo } from '../../equipe/__tests__/cenario-de-equipe.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { avisadosEm, eventosDeConta } from './apoio-de-avisos-da-conta.js';
import { BANCO, CAIXA, criada, criar } from './cenario-de-contas.js';

const logs: string[] = [];
const logger = criarLogger('trace', { write: (linha: string) => logs.push(linha) });

/** O app da composição real, com o log do livro e o dos erros guardados. */
const container = montarContainer(
  Env.carregar({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    LOG_LEVEL: 'silent',
    COOKIE_SEGREDO: SEGREDO_COOKIE,
    LIMITE_REQUISICOES_POR_MINUTO: '10000',
  }),
);
const avulsas = montarAvulsas({ banco: container.banco, logger });
const app = new App({
  ...container,
  logger,
  rastreador: new LogRastreador(logger),
  controllers: { ...container.controllers, avulsas },
}).montar();

afterAll(async () => {
  await container.banco.encerrar();
  await encerrarTudo();
  await encerrarPools();
});

const ADMIN = { papel: 'admin_empresa' } as const;
const FINANCEIRO = { papel: 'financeiro', extras: ['cadastros.gerenciar'] } as const;
const doFinanceiro = { papel: FINANCEIRO.papel, extras: [...FINANCEIRO.extras] };

const mudarVinculo = async (id: string, campo: 'papel' | 'status', valor: string): Promise<unknown> =>
  dono.query(`update organizacao_usuarios set ${campo} = $2 where id = $1`, [id, valor]);

/** Quem recebeu, sem repetir ninguém por engano. */
const quemRecebeu = async (empresa: string, ids: readonly string[]): Promise<string[]> =>
  (await avisadosEm(empresa, ids)).map(({ usuarioId }) => usuarioId).sort();

describe('administradores entre a ação e a entrega', () => {
  it('vale quem é administrador na entrega; quem entra depois dela não recebe o aviso velho', async () => {
    const { empresa, ator, sessao } = await cenario(app, doFinanceiro);
    const [fica, suspenso, rebaixado, removido, desativado] = [
      await criarMembro(empresa, ADMIN),
      await criarMembro(empresa, ADMIN),
      await criarMembro(empresa, ADMIN),
      await criarMembro(empresa, ADMIN),
      await criarMembro(empresa, ADMIN),
    ];
    const convidado = await criarMembro(empresa, { ...ADMIN, status: 'convidado' });
    const promovido = await criarMembro(empresa, { papel: 'operador' });
    await criada(app, sessao);

    await mudarVinculo(suspenso.vinculoId, 'status', 'suspenso');
    await mudarVinculo(rebaixado.vinculoId, 'papel', 'operador');
    await dono.query('delete from organizacao_usuarios where id = $1', [removido.vinculoId]);
    await banco.comSistema(async (tx) =>
      tx.usuario.update({ where: { id: desativado.usuarioId }, data: { ativo: false } }),
    );
    await mudarVinculo(promovido.vinculoId, 'papel', 'admin_empresa');
    // Virou administrador, mas foi quem cadastrou.
    await mudarVinculo(ator.vinculoId, 'papel', 'admin_empresa');
    const novo = await criarMembro(empresa, ADMIN);

    const membros = [fica, suspenso, rebaixado, removido, desativado, convidado, promovido, ator, novo];
    const todos = membros.map(({ usuarioId }) => usuarioId);
    const esperados = [fica, suspenso, promovido, novo].map(({ usuarioId }) => usuarioId).sort();
    expect(await quemRecebeu(empresa, todos)).toEqual(esperados);

    const atrasado = await criarMembro(empresa, ADMIN);
    expect(await quemRecebeu(empresa, [...todos, atrasado.usuarioId])).toEqual(esperados);
  });

  it('único administrador que cadastra: só recebe quem virou administrador antes da entrega', async () => {
    const { empresa, ator, sessao } = await cenario(app);
    await criada(app, sessao);
    const novo = await criarMembro(empresa, ADMIN);
    expect(await quemRecebeu(empresa, [ator.usuarioId, novo.usuarioId])).toEqual([novo.usuarioId]);
  });
});

describe('outra empresa', () => {
  it('não recebe; quem administra as duas recebe só o da empresa da conta', async () => {
    const [nossa, alheia] = [await cenario(app, doFinanceiro), await cenario(app)];
    const comum = await criarMembro(nossa.empresa, ADMIN);
    await gravarVinculo(alheia.empresa, comum.usuarioId, ADMIN);
    await criada(app, nossa.sessao);
    const todos = [nossa.ator.usuarioId, alheia.ator.usuarioId, comum.usuarioId];
    const recebidas = await avisadosEm(nossa.empresa, todos);
    expect(recebidas).toMatchObject([{ usuarioId: comum.usuarioId, organizacaoId: nossa.empresa }]);
    expect(await eventosDeConta(alheia.empresa)).toEqual([]);
  });
});

describe('nome da conta no aviso', () => {
  it.each([
    ['100 letras', 'x'.repeat(100), `${'x'.repeat(79)}…`],
    ['50 emojis em 100 unidades', '🚜'.repeat(50), '🚜'.repeat(50)],
    ['o corte cai num emoji com tom de pele', 'x'.repeat(78) + '👍🏽'.repeat(5), `${'x'.repeat(78)}👍🏽…`],
    ['aspas e espaços', 'Caixa  "obra" “2”', "Caixa 'obra' '2'"],
  ])('%s', async (_caso, nome, noAviso) => {
    const { empresa, sessao } = await cenario(app, doFinanceiro);
    const { usuarioId } = await criarMembro(empresa, ADMIN);
    await criada(app, sessao, { ...CAIXA, nome });
    const [recebida] = await avisadosEm(empresa, [usuarioId]);
    expect(recebida?.titulo).toBe(`Conta nova: "${noAviso}"`);
  });

  it('quebra de linha: a rota recusa; vinda do banco, o aviso sai numa linha só', async () => {
    const { empresa, sessao } = await cenario(app, doFinanceiro);
    const { usuarioId } = await criarMembro(empresa, ADMIN);
    expect((await criar(app, sessao, { ...CAIXA, nome: 'Caixa\nobra' })).status).toBe(400);
    expect(await eventosDeConta(empresa)).toEqual([]);
    const { id } = await criada(app, sessao);
    const nome = 'Caixa\r\nobra\u2028Centro\u200b';
    await dono.query('update contas_financeiras set nome = $2 where id = $1', [id, nome]);
    const [recebida] = await avisadosEm(empresa, [usuarioId]);
    expect(recebida?.titulo).toBe('Conta nova: "Caixa obra Centro"');
  });
});

/** Entrega pelo despachante do worker, com o log dele; a fila tem só os eventos dados. */
async function despachar(lote: EventoDoOutbox[]): Promise<{ entregues: number; falhas: number }> {
  const despachante = new DespachanteDoOutbox({
    banco,
    outbox: {
      reservarLote: async () => Promise.resolve(lote),
      marcarProcessados: async () => Promise.resolve(),
      desistir: async () => Promise.resolve(),
      registrarFalha: async () => Promise.resolve({ desistido: true }),
    },
    destino: new DestinoPorTipo(new Map(montarDestinosDeConta({ banco })), new DestinoNoLog(logger)),
    logger,
    rastreador: new LogRastreador(logger),
  });
  return despachante.publicarLote();
}

async function linhasEm(tabela: 'eventos_outbox' | 'notificacoes', empresa: string): Promise<string[]> {
  const { rows } = await dono.query<{ linha: string }>(
    `select to_jsonb(t)::text as linha from ${tabela} t where organizacao_id = $1`,
    [empresa],
  );
  return rows.map(({ linha }) => linha);
}

describe('valor, banco, agência e conta', () => {
  it('não saem em aviso, outbox nem log, nem quando a entrega falha', async () => {
    logs.length = 0;
    const [{ empresa, sessao }, alheia] = [await cenario(app), await cenario(app)];
    await assinar({ organizacaoId: empresa }, { modulos: ['bancario'] });
    await criarMembro(empresa, ADMIN);
    const contaOrigemId = await novaConta(empresa, '90000.00');
    const dados = { bancoCodigo: '341', agencia: '7319', conta: '20458731-6', saldoInicial: '48765.43' };
    const { id: contaDestinoId } = await criada(app, sessao, { ...BANCO, ...dados, nome: 'Caixa obra' });
    const corpo = { contaOrigemId, contaDestinoId, valor: '51234.87', dataEfetiva: '2026-12-20' };
    statusDe(await postarEm({ app }, sessao, { caminho: '/transferencias', corpo }), 201);

    const eventos = await eventosDeConta(empresa);
    expect(eventos.map(({ tipo }) => tipo)).toEqual(['conta.criada', 'conta.primeira_transferencia']);
    expect(await despachar(eventos)).toEqual({ entregues: 2, falhas: 0 });
    // O evento com a empresa trocada não acha a conta: falha, vai ao log e ninguém é avisado.
    const trocados = eventos.map((evento) => ({ ...evento, organizacaoId: alheia.empresa }));
    expect(await despachar(trocados)).toEqual({ entregues: 0, falhas: 2 });
    expect(await linhasEm('notificacoes', alheia.empresa)).toEqual([]);

    const [avisos, outbox] = [
      await linhasEm('notificacoes', empresa),
      await linhasEm('eventos_outbox', empresa),
    ];
    expect([avisos.length, outbox.length]).toEqual([2, 2]);
    const doLog = logs.join('');
    expect(doLog).toContain('ContaForaDaEmpresa');
    for (const texto of [...avisos, ...outbox, doLog]) {
      expect(texto).not.toMatch(/20458731|48765|51234|"(341|7319)"/);
      expect(texto).not.toMatch(/"(valor|saldo\w*|banco\w*|agencia|conta)" ?:/);
    }
    expect(doLog).not.toContain('Caixa obra');
  });
});
