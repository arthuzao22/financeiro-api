// S5.6b · mudar uma regra avisa os outros administradores (D64 d, P-44): a rota publica
// `regra_aprovacao.mudou` na transação da mudança e o destino do worker grava, no Postgres real.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { montarDestinoDaRegraMudou } from '../../../composicao/aprovacoes.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { criarLogger } from '../../../infra/logger.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { banco, encerrarTudo, entrar } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { ACOES_NA_REGRA } from '../eventos/eventos-de-aprovacoes.js';
import {
  alterar,
  alterarOk,
  type Cena,
  cenaDeRegras,
  corpoDaRegra,
  criarOk,
  dePapel,
  gravadoNa,
  pessoa,
  postar,
  type Regra,
} from './apoio-de-regras.js';

const [tipoDoEvento, destino] = montarDestinoDaRegraMudou({ banco, logger: criarLogger('silent') });

afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const Eventos = z.array(
  z.object({
    id: z.string().transform(BigInt),
    organizacaoId: z.string(),
    tipo: z.string(),
    agregadoTipo: z.string(),
    agregadoId: z.string(),
    payload: z.unknown(),
  }),
);

/** Eventos da empresa, na ordem do worker. */
async function eventosDa(empresa: string): Promise<EventoDoOutbox[]> {
  const { rows } = await dono.query(
    `select id::text, organizacao_id as "organizacaoId", tipo, agregado_tipo as "agregadoTipo",
            agregado_id as "agregadoId", payload
       from eventos_outbox where organizacao_id = $1 and tipo = 'regra_aprovacao.mudou' order by id`,
    [empresa],
  );
  return Eventos.parse(rows);
}

async function entregarTodos(empresa: string): Promise<void> {
  for (const evento of await eventosDa(empresa)) await destino.entregar(evento);
}

interface Recebida {
  readonly usuarioId: string;
  readonly organizacaoId: string | null;
  readonly tipo: string;
  readonly titulo: string;
  readonly dados: unknown;
}

async function recebidasPor(usuarioIds: readonly string[]): Promise<Recebida[]> {
  return banco.comSistema(async (tx) =>
    tx.notificacao.findMany({
      where: { usuarioId: { in: [...usuarioIds] } },
      select: { usuarioId: true, organizacaoId: true, tipo: true, titulo: true, dados: true },
      orderBy: { id: 'asc' },
    }),
  );
}

const outroAdmin = async (cena: Cena): Promise<string> => pessoa(cena, { papel: 'admin_empresa' });

const naVersao = (regra: Regra, acao: string, versao: number): object => ({
  dados: { regraId: regra.id, acao, deduplicacao: `${regra.id}:v${String(versao)}` },
});

describe('S5.6b · regra_aprovacao.mudou', () => {
  it('criar, alterar, desativar e ativar avisam os outros administradores, e não o autor', async () => {
    const cena = await cenaDeRegras();
    const [bia, caio] = [await outroAdmin(cena), await outroAdmin(cena)];
    const criada = await criarOk(cena);
    const alterada = await alterarOk(cena, criada, { niveis: [dePapel('admin_empresa', 2)] });
    const desativada = await alterarOk(cena, alterada, { ativo: false, nome: 'Alçada nova' });
    await alterarOk(cena, desativada, { ativo: true });

    const eventos = await eventosDa(cena.empresa);
    const autorId = cena.usuarioId;
    expect(eventos.map((evento) => evento.payload)).toEqual(
      ACOES_NA_REGRA.map((_acao, i) => ({
        acao: ['criada', 'alterada', 'desativada', 'ativada'][i],
        autorId,
        versao: i + 1,
      })),
    );
    expect(eventos.every((e) => e.agregadoId === criada.id && e.tipo === tipoDoEvento)).toBe(true);

    await entregarTodos(cena.empresa);

    expect(await recebidasPor([autorId])).toEqual([]);
    for (const usuarioId of [bia, caio]) {
      const recebidas = await recebidasPor([usuarioId]);
      expect(recebidas).toMatchObject([
        naVersao(criada, 'criada', 1),
        naVersao(criada, 'alterada', 2),
        naVersao(criada, 'desativada', 3),
        naVersao(criada, 'ativada', 4),
      ]);
      expect(recebidas.every((linha) => linha.organizacaoId === cena.empresa)).toBe(true);
      expect(recebidas.at(-1)).toMatchObject({
        tipo: 'regra_de_aprovacao_alterada',
        titulo: 'Regra de aprovação "Alçada nova" ativada',
      });
    }
  });

  it('PATCH sem mudança real não publica; recusado (versão velha, regra inválida) também não', async () => {
    const cena = await cenaDeRegras();
    const regra = await criarOk(cena);
    const mudar = async (corpo: object): Promise<number> =>
      (await alterar(cena, { id: regra.id, corpo })).status;

    expect(await mudar({ versao: 1, nome: regra.nome, ativo: true })).toBe(200);
    expect(await mudar({ versao: 2, nome: 'Outra' })).toBe(409);
    expect(await mudar({ versao: 1, valorMinimo: '10.00', valorMaximo: '1.00' })).toBe(422);

    expect(await eventosDa(cena.empresa)).toHaveLength(1);
  });

  it('financeiro com aprovacoes.configurar extra muda a regra: todos os administradores são avisados', async () => {
    const cena = await cenaDeRegras();
    const admins = [cena.usuarioId, await outroAdmin(cena)];
    const autor = await criarMembro(cena.empresa, {
      papel: 'financeiro',
      extras: ['aprovacoes.configurar'],
    });
    const sessao = await entrar(cena.app, autor.email);

    expect((await postar(cena, { corpo: corpoDaRegra(), sessao })).status).toBe(201);
    await entregarTodos(cena.empresa);

    const recebidas = await recebidasPor(admins);
    expect(recebidas.map((linha) => linha.usuarioId).sort()).toEqual([...admins].sort());
  });

  it('falha depois de publicar desfaz tudo, ao criar e ao desativar: regra, auditoria e evento', async () => {
    const cena = await cenaDeRegras();
    const regra = await criarOk(cena);
    const antes = await gravadoNa(cena.empresa);
    const publicar = vi
      .spyOn(OutboxPublisher.prototype, 'publicar')
      .mockImplementation(async (tx, evento) => {
        await new OutboxPublisher().publicarLote(tx, [evento]);
        throw new Error('falha de teste');
      });

    expect((await postar(cena, { corpo: corpoDaRegra() })).status).toBe(500);
    const desativar = { id: regra.id, corpo: { versao: regra.versao, ativo: false } };
    expect((await alterar(cena, desativar)).status).toBe(500);

    expect(publicar).toHaveBeenCalledTimes(2);
    expect(await gravadoNa(cena.empresa)).toEqual(antes);
  });

  it('só administrador com conta ativa e vínculo ativo ou suspenso; outra empresa não recebe', async () => {
    const [cena, outra] = [await cenaDeRegras(), await cenaDeRegras()];
    const avisados = [
      await outroAdmin(cena),
      await pessoa(cena, { papel: 'admin_empresa', status: 'suspenso' }),
    ];
    const fora = [
      await pessoa(cena, { papel: 'admin_empresa', status: 'convidado' }),
      await pessoa(cena, { papel: 'admin_empresa', ativo: false }),
      await pessoa(cena, { papel: 'financeiro' }),
      await outroAdmin(outra),
      outra.usuarioId,
    ];
    await criarOk(cena);

    await entregarTodos(cena.empresa);

    const recebidas = await recebidasPor(avisados);
    expect(recebidas.map((linha) => linha.usuarioId).sort()).toEqual([...avisados].sort());
    expect(await recebidasPor(fora)).toEqual([]);
  });

  it('evento da empresa A com a regra da empresa B: ninguém das duas é avisado', async () => {
    const [a, b] = [await cenaDeRegras(), await cenaDeRegras()];
    const admins = [await outroAdmin(a), await outroAdmin(b), a.usuarioId, b.usuarioId];
    const regraDaB = await criarOk(b);
    const [evento] = await eventosDa(b.empresa);
    expect(evento?.agregadoId).toBe(regraDaB.id);

    if (evento === undefined) return;
    const entrega = destino.entregar({ ...evento, organizacaoId: a.empresa });
    await expect(entrega).rejects.toMatchObject({ name: 'RegraForaDaEmpresa' });

    expect(await recebidasPor(admins)).toEqual([]);
  });

  it('o mesmo evento entregue duas vezes, também em paralelo, avisa uma vez', async () => {
    const cena = await cenaDeRegras();
    const admin = await outroAdmin(cena);
    await criarOk(cena);

    await Promise.all([entregarTodos(cena.empresa), entregarTodos(cena.empresa)]);
    await entregarTodos(cena.empresa);

    expect(await recebidasPor([admin])).toHaveLength(1);
  });

  it('administrador único: o evento sai e ninguém é avisado', async () => {
    const cena = await cenaDeRegras();
    await criarOk(cena);
    expect(await eventosDa(cena.empresa)).toHaveLength(1);
    await entregarTodos(cena.empresa);
    expect(await recebidasPor([cena.usuarioId])).toEqual([]);
  });
});
