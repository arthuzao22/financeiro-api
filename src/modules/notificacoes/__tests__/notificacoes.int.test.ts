// S2.8 · /notificacoes (docs/04 P09, D41): as do próprio usuário (sem empresa + empresa ativa),
// paginadas por cursor; marcar uma ou todas como lidas com `lida_em = now()` no SQL.
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  type SessaoWeb,
  trocar,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  ContagemResposta,
  gravarNotificacao,
  lidaEmDe,
  ListaResposta,
  listar,
  contar,
  MarcadasResposta,
  marcarLida,
  marcarTodas,
  NotificacaoResposta,
} from './cenario-de-notificacoes.js';

const MINUTO_MS = 60_000;

let app: Express;

beforeAll(() => {
  app = novaApp();
});

afterAll(async () => {
  await encerrarTudo();
});

interface Cenario {
  readonly empresaA: string;
  readonly empresaB: string;
  readonly usuarioId: string;
  readonly sessao: SessaoWeb;
}

/** Usuário com vínculo ativo em A e em B, logado com A ativa. */
async function cenario(): Promise<Cenario> {
  const empresaA = await criarEmpresa({ nome: 'Loja A' });
  const empresaB = await criarEmpresa({ nome: 'Loja B' });
  const usuario = await criarUsuario();
  await vincular(empresaA, usuario.id);
  await vincular(empresaB, usuario.id);
  const sessao = await entrar(app, usuario.email);
  expect((await trocar(app, sessao, empresaA)).status).toBe(200);
  return { empresaA, empresaB, usuarioId: usuario.id, sessao };
}

function minutosAtras(minutos: number): Date {
  return new Date(Date.now() - minutos * MINUTO_MS);
}

describe('S2.8 · GET /notificacoes', () => {
  it('lista as da empresa ativa e as sem empresa, mais recentes primeiro, por cursor', async () => {
    const { empresaA, usuarioId, sessao } = await cenario();
    const ids = [];
    for (const minutos of [4, 3, 2]) {
      ids.push(
        await gravarNotificacao({ usuarioId, organizacaoId: empresaA, criadaEm: minutosAtras(minutos) }),
      );
    }
    ids.push(await gravarNotificacao({ usuarioId, organizacaoId: null, criadaEm: minutosAtras(1) }));

    const primeira = ListaResposta.parse((await listar(app, sessao, '?limite=3')).body);
    const cursor = primeira.meta.proximoCursor ?? '';
    const segunda = ListaResposta.parse((await listar(app, sessao, `?limite=3&cursor=${cursor}`)).body);

    expect(primeira.dados.map((n) => n.id)).toEqual([ids[3], ids[2], ids[1]]);
    expect(primeira.dados[0]?.organizacaoId).toBeNull();
    expect(primeira.dados[1]?.organizacaoId).toBe(empresaA);
    expect(cursor).not.toBe('');
    expect(segunda.dados.map((n) => n.id)).toEqual([ids[0]]);
    expect(segunda.meta.proximoCursor).toBeNull();
  });

  it('somenteNaoLidas=true deixa de fora as lidas; a contagem só soma as não lidas', async () => {
    const { empresaA, usuarioId, sessao } = await cenario();
    const naoLida = await gravarNotificacao({ usuarioId, organizacaoId: empresaA });
    await gravarNotificacao({ usuarioId, organizacaoId: empresaA, lidaEm: minutosAtras(1) });

    const todas = ListaResposta.parse((await listar(app, sessao)).body);
    const naoLidas = ListaResposta.parse((await listar(app, sessao, '?somenteNaoLidas=true')).body);
    const contagem = ContagemResposta.parse((await contar(app, sessao)).body);

    expect(todas.dados).toHaveLength(2);
    expect(naoLidas.dados.map((n) => n.id)).toEqual([naoLida]);
    expect(contagem.dados).toEqual({ naoLidas: 1 });
  });

  it('escopo: as da empresa B não aparecem com a A ativa; trocando para B, as de A somem', async () => {
    const { empresaA, empresaB, usuarioId, sessao } = await cenario();
    const daA = await gravarNotificacao({ usuarioId, organizacaoId: empresaA });
    const daB = await gravarNotificacao({ usuarioId, organizacaoId: empresaB });
    const semEmpresa = await gravarNotificacao({ usuarioId, organizacaoId: null });

    const comA = ListaResposta.parse((await listar(app, sessao)).body).dados.map((n) => n.id);
    expect((await trocar(app, sessao, empresaB)).status).toBe(200);
    const comB = ListaResposta.parse((await listar(app, sessao)).body).dados.map((n) => n.id);

    expect(comA.sort()).toEqual([daA, semEmpresa].sort());
    expect(comB.sort()).toEqual([daB, semEmpresa].sort());
    expect(ContagemResposta.parse((await contar(app, sessao)).body).dados.naoLidas).toBe(2);
  });

  it('sem empresa ativa: só as sem empresa (ex.: o admin da plataforma)', async () => {
    const usuario = await criarUsuario();
    const outra = await criarEmpresa();
    await vincular(outra, usuario.id, { status: 'suspenso' });
    const semEmpresa = await gravarNotificacao({ usuarioId: usuario.id, organizacaoId: null });
    await gravarNotificacao({ usuarioId: usuario.id, organizacaoId: outra });
    const sessao = await entrar(app, usuario.email);

    const lista = ListaResposta.parse((await listar(app, sessao)).body);

    expect(sessao.me.organizacaoAtiva).toBeNull();
    expect(lista.dados.map((n) => n.id)).toEqual([semEmpresa]);
    expect(ContagemResposta.parse((await contar(app, sessao)).body).dados.naoLidas).toBe(1);
  });

  it('não vê as de outro usuário da mesma empresa', async () => {
    const { empresaA, sessao } = await cenario();
    const colega = await criarUsuario();
    await vincular(empresaA, colega.id);
    await gravarNotificacao({ usuarioId: colega.id, organizacaoId: empresaA });

    expect(ListaResposta.parse((await listar(app, sessao)).body).dados).toEqual([]);
  });

  it('400 com filtro desconhecido ou cursor inválido; 401 sem sessão', async () => {
    const { sessao } = await cenario();

    const desconhecido = await listar(app, sessao, '?lidas=true');
    const cursor = await listar(app, sessao, '?cursor=xyz');
    const semSessao = await listar(app, { ...sessao, sid: 'nada' });

    expect(desconhecido.status).toBe(400);
    expect(erroDe(desconhecido).codigo).toBe('validacao');
    expect(erroDe(cursor).codigo).toBe('cursor_invalido');
    expect(semSessao.status).toBe(401);
  });
});

describe('S2.8 · POST /notificacoes/:id/lida', () => {
  it('marca com lida_em do banco; marcar de novo devolve a mesma, sem mudar o lida_em', async () => {
    const { empresaA, usuarioId, sessao } = await cenario();
    const id = await gravarNotificacao({ usuarioId, organizacaoId: empresaA });
    const antes = Date.now();

    const primeira = await marcarLida(app, id, { sessao });
    const lidaEm = await lidaEmDe(id);
    const segunda = await marcarLida(app, id, { sessao });

    expect(primeira.status).toBe(200);
    const dto = NotificacaoResposta.parse(primeira.body).dados;
    expect(lidaEm).not.toBeNull();
    expect(lidaEm?.getTime()).toBeLessThanOrEqual(Date.now());
    expect(lidaEm?.getTime()).toBeGreaterThan(antes - MINUTO_MS);
    expect(dto.lidaEm).toBe(lidaEm?.toISOString());
    expect(NotificacaoResposta.parse(segunda.body).dados).toEqual(dto);
    expect(await lidaEmDe(id)).toEqual(lidaEm);
  });

  it('o DTO não expõe a chave de deduplicação nem o usuário', async () => {
    const { usuarioId, sessao } = await cenario();
    const id = await gravarNotificacao({ usuarioId });

    const dto = NotificacaoResposta.parse((await marcarLida(app, id, { sessao })).body).dados;

    expect(Object.keys(dto).sort()).toEqual(
      ['corpo', 'criadaEm', 'dados', 'id', 'lidaEm', 'organizacaoId', 'tipo', 'titulo'].sort(),
    );
    expect(dto.dados).toEqual({ origem: 'teste' });
  });

  it('de outro usuário → 404 e nada muda', async () => {
    const { empresaA, sessao } = await cenario();
    const colega = await criarUsuario();
    await vincular(empresaA, colega.id);
    const doColega = await gravarNotificacao({ usuarioId: colega.id, organizacaoId: empresaA });

    const resposta = await marcarLida(app, doColega, { sessao });

    expect(resposta.status).toBe(404);
    expect(erroDe(resposta).codigo).toBe('nao_encontrado');
    expect(await lidaEmDe(doColega)).toBeNull();
  });

  it('da outra empresa do próprio usuário (não ativa) → 404 e nada muda', async () => {
    const { empresaB, usuarioId, sessao } = await cenario();
    const daB = await gravarNotificacao({ usuarioId, organizacaoId: empresaB });

    const resposta = await marcarLida(app, daB, { sessao });

    expect(resposta.status).toBe(404);
    expect(await lidaEmDe(daB)).toBeNull();
  });

  it('sem Idempotency-Key → 400; a mesma chave repete a resposta guardada', async () => {
    const { usuarioId, sessao } = await cenario();
    const id = await gravarNotificacao({ usuarioId });
    const chave = novaChave('lida');

    const semChave = await marcarLida(app, id, { sessao, chave: null });
    const primeira = await marcarLida(app, id, { sessao, chave });
    const repetida = await marcarLida(app, id, { sessao, chave });

    expect(semChave.status).toBe(400);
    expect(erroDe(semChave).codigo).toBe('idempotency_key_obrigatoria');
    expect(repetida.headers['idempotent-replayed']).toBe('true');
    expect(repetida.body).toEqual(primeira.body);
  });
});

describe('S2.8 · POST /notificacoes/lidas', () => {
  it('marca todas as não lidas do recorte, até o instante ate; as da outra empresa ficam', async () => {
    const { empresaA, empresaB, usuarioId, sessao } = await cenario();
    const antiga = await gravarNotificacao({
      usuarioId,
      organizacaoId: empresaA,
      criadaEm: minutosAtras(10),
    });
    const recente = await gravarNotificacao({ usuarioId, organizacaoId: null, criadaEm: minutosAtras(1) });
    const daB = await gravarNotificacao({ usuarioId, organizacaoId: empresaB, criadaEm: minutosAtras(10) });

    const ate = await marcarTodas(app, { ate: minutosAtras(5).toISOString() }, { sessao });
    const lidaDaAntiga = await lidaEmDe(antiga);
    const resto = await marcarTodas(app, {}, { sessao });
    const nada = await marcarTodas(app, {}, { sessao });

    expect(MarcadasResposta.parse(ate.body).dados).toEqual({ marcadas: 1 });
    expect(lidaDaAntiga).not.toBeNull();
    expect(MarcadasResposta.parse(resto.body).dados).toEqual({ marcadas: 1 });
    expect(await lidaEmDe(recente)).not.toBeNull();
    expect(await lidaEmDe(antiga)).toEqual(lidaDaAntiga);
    expect(MarcadasResposta.parse(nada.body).dados).toEqual({ marcadas: 0 });
    expect(await lidaEmDe(daB)).toBeNull();
    expect(ContagemResposta.parse((await contar(app, sessao)).body).dados.naoLidas).toBe(0);
  });

  it('400 com campo desconhecido ou ate inválido', async () => {
    const { sessao } = await cenario();

    const campo = await marcarTodas(app, { todas: true }, { sessao });
    const data = await marcarTodas(app, { ate: 'ontem' }, { sessao });

    expect(campo.status).toBe(400);
    expect(erroDe(campo).codigo).toBe('validacao');
    expect(data.status).toBe(400);
  });

  it('403 csrf_invalido sem o token CSRF', async () => {
    const { sessao } = await cenario();

    const resposta = await marcarTodas(app, {}, { sessao: { ...sessao, csrf: 'errado' } });

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('csrf_invalido');
  });
});
