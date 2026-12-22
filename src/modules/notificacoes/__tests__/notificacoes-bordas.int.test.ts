// S2.8 · bordas de /notificacoes e do consumidor `notificacao.criar`: corrida entre marcações,
// cursor nos extremos, `ate` fora do intervalo, admin da plataforma sem empresa ativa e
// `usuarioIds` vazio, repetido ou com usuário inexistente.
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { montarDestinoDeNotificacoes } from '../../../composicao/notificacoes.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { criarLogger } from '../../../infra/logger.js';
import { ErroPermanenteDoEvento } from '../../../infra/outbox/erro-permanente-do-evento.js';
import type { EventoDoOutbox } from '../../../infra/outbox/evento-do-outbox.js';
import {
  banco,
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
import {
  criarAdmin,
  encerrarDono,
  entrarComoAdmin,
} from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { EVENTO_NOTIFICAR } from '../eventos/eventos-de-notificacoes.js';
import {
  ContagemResposta,
  contar,
  gravarNotificacao,
  lidaEmDe,
  ListaResposta,
  listar,
  MarcadasResposta,
  marcarLida,
  marcarTodas,
  NotificacaoResposta,
} from './cenario-de-notificacoes.js';

const MINUTO_MS = 60_000;
const LIMITE_MAXIMO = 200;
const RODADAS_DE_CORRIDA = 5;

let app: Express;
/** Linhas de log do destino (nível warn), para conferir o descarte. */
const logs: string[] = [];
const logger = criarLogger('warn', { write: (linha: string) => logs.push(linha) });
const [, destino] = montarDestinoDeNotificacoes({ banco, logger });

beforeAll(() => {
  app = novaApp();
});

afterAll(async () => {
  await encerrarDono();
  await encerrarTudo();
});

interface Cenario {
  readonly empresa: string;
  readonly usuarioId: string;
  readonly sessao: SessaoWeb;
}

/** Usuário com vínculo ativo numa empresa, logado com ela ativa. */
async function cenario(): Promise<Cenario> {
  const empresa = await criarEmpresa();
  const usuario = await criarUsuario();
  await vincular(empresa, usuario.id);
  const sessao = await entrar(app, usuario.email);
  expect((await trocar(app, sessao, empresa)).status).toBe(200);
  return { empresa, usuarioId: usuario.id, sessao };
}

function minutosAtras(minutos: number): Date {
  return new Date(Date.now() - minutos * MINUTO_MS);
}

async function idsListados(sessao: SessaoWeb, consulta = ''): Promise<string[]> {
  return ListaResposta.parse((await listar(app, sessao, consulta)).body).dados.map((n) => n.id);
}

/** Percorre todas as páginas seguindo `proximoCursor`; devolve os ids e quantas páginas leu. */
async function todasAsPaginas(
  sessao: SessaoWeb,
  limite: number,
): Promise<{ ids: string[]; paginas: number }> {
  const ids: string[] = [];
  let cursor: string | null = null;
  let paginas = 0;
  do {
    const sufixo: string = cursor === null ? '' : `&cursor=${cursor}`;
    const pagina = ListaResposta.parse(
      (await listar(app, sessao, `?limite=${String(limite)}${sufixo}`)).body,
    );
    ids.push(...pagina.dados.map((n) => n.id));
    cursor = pagina.meta.proximoCursor;
    paginas += 1;
  } while (cursor !== null && paginas <= 20);
  return { ids, paginas };
}

describe('S2.8 · corrida entre marcações', () => {
  it('marcarTodas × marcarLida simultâneos: 200 nos dois, lida_em gravado uma vez só', async () => {
    const { empresa, usuarioId, sessao } = await cenario();

    for (let rodada = 0; rodada < RODADAS_DE_CORRIDA; rodada += 1) {
      const alvo = await gravarNotificacao({ usuarioId, organizacaoId: empresa });
      const outra = await gravarNotificacao({ usuarioId, organizacaoId: null });

      const [todas, uma] = await Promise.all([
        marcarTodas(app, {}, { sessao }),
        marcarLida(app, alvo, { sessao }),
      ]);

      expect(todas.status).toBe(200);
      expect(uma.status).toBe(200);
      const lidaEm = await lidaEmDe(alvo);
      expect(lidaEm).not.toBeNull();
      // Quem chegou depois não regravou: o DTO do marcarLida mostra o instante que ficou no banco.
      expect(NotificacaoResposta.parse(uma.body).dados.lidaEm).toBe(lidaEm?.toISOString());
      const { marcadas } = MarcadasResposta.parse(todas.body).dados;
      expect([1, 2]).toContain(marcadas);
      expect(await lidaEmDe(outra)).not.toBeNull();
    }
    expect(ContagemResposta.parse((await contar(app, sessao)).body).dados.naoLidas).toBe(0);
  });

  it('dois marcarTodas simultâneos: cada notificação é contada por um só (soma = total)', async () => {
    const { empresa, usuarioId, sessao } = await cenario();
    const ids = [];
    for (let i = 0; i < 6; i += 1) ids.push(await gravarNotificacao({ usuarioId, organizacaoId: empresa }));

    const respostas = await Promise.all([marcarTodas(app, {}, { sessao }), marcarTodas(app, {}, { sessao })]);

    const soma = respostas
      .map((r) => MarcadasResposta.parse(r.body).dados.marcadas)
      .reduce((a, b) => a + b, 0);
    expect(respostas.map((r) => r.status)).toEqual([200, 200]);
    expect(soma).toBe(ids.length);
    for (const id of ids) expect(await lidaEmDe(id)).not.toBeNull();
  });
});

describe('S2.8 · cursor e limite', () => {
  it('página final exata: limite igual ao total devolve proximoCursor null (sem página vazia)', async () => {
    const { usuarioId, sessao } = await cenario();
    for (const minutos of [3, 2, 1]) await gravarNotificacao({ usuarioId, criadaEm: minutosAtras(minutos) });

    const pagina = ListaResposta.parse((await listar(app, sessao, '?limite=3')).body);

    expect(pagina.dados).toHaveLength(3);
    expect(pagina.meta.proximoCursor).toBeNull();
  });

  it('total múltiplo do limite: a última página cheia já fecha o cursor', async () => {
    const { usuarioId, sessao } = await cenario();
    for (const minutos of [4, 3, 2, 1]) {
      await gravarNotificacao({ usuarioId, criadaEm: minutosAtras(minutos) });
    }

    const { ids, paginas } = await todasAsPaginas(sessao, 2);

    expect(paginas).toBe(2);
    expect(ids).toHaveLength(4);
  });

  it('sem nenhuma notificação: lista vazia e proximoCursor null', async () => {
    const { sessao } = await cenario();

    const pagina = ListaResposta.parse((await listar(app, sessao)).body);

    expect(pagina).toEqual({ dados: [], meta: { proximoCursor: null } });
  });

  it.each([
    ['0', 400],
    [String(LIMITE_MAXIMO + 1), 400],
    ['-1', 400],
    ['1.5', 400],
    ['1', 200],
    [String(LIMITE_MAXIMO), 200],
  ])('limite=%s → %i', async (limite, status) => {
    const { usuarioId, sessao } = await cenario();
    await gravarNotificacao({ usuarioId });

    const resposta = await listar(app, sessao, `?limite=${limite}`);

    expect(resposta.status).toBe(status);
    if (status === 400) expect(erroDe(resposta).codigo).toBe('validacao');
  });

  it('criada_em igual: ordem estável por id, sem repetir nem pular entre páginas', async () => {
    const { empresa, usuarioId, sessao } = await cenario();
    const mesmoInstante = minutosAtras(1);
    const ids = [];
    for (let i = 0; i < 5; i += 1) {
      ids.push(await gravarNotificacao({ usuarioId, organizacaoId: empresa, criadaEm: mesmoInstante }));
    }

    const { ids: paginados } = await todasAsPaginas(sessao, 2);
    const deUmaVez = await idsListados(sessao, '?limite=10');
    const deNovo = await idsListados(sessao, '?limite=10');

    expect(paginados).toEqual([...ids].sort().reverse());
    expect(deUmaVez).toEqual(paginados);
    expect(deNovo).toEqual(deUmaVez);
  });

  it('criada_em com microssegundos no mesmo milissegundo: o cursor não pula nem repete', async () => {
    const { empresa, usuarioId, sessao } = await cenario();
    const ids = [novoUuidV7(), novoUuidV7(), novoUuidV7()];
    const instantes = [
      '2026-12-01T12:00:00.123100Z',
      '2026-12-01T12:00:00.123900Z',
      '2026-12-01T12:00:00.123500Z',
    ];
    await banco.comSistema(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx.$executeRaw`insert into notificacoes (id, organizacao_id, usuario_id, tipo, titulo, created_at)
          values (${id}::uuid, ${empresa}::uuid, ${usuarioId}::uuid, 'teste', 'Micro', ${instantes[i]}::timestamptz)`;
      }
    });

    const { ids: paginados } = await todasAsPaginas(sessao, 1);

    expect(paginados).toEqual([...ids].sort().reverse());
  });
});

describe('S2.8 · marcar todas com ate fora do intervalo', () => {
  it('ate no futuro: marca todas as não lidas existentes', async () => {
    const { empresa, usuarioId, sessao } = await cenario();
    const antiga = await gravarNotificacao({ usuarioId, organizacaoId: empresa, criadaEm: minutosAtras(60) });
    const recente = await gravarNotificacao({ usuarioId, organizacaoId: null });

    const resposta = await marcarTodas(
      app,
      { ate: new Date(Date.now() + 60 * MINUTO_MS).toISOString() },
      { sessao },
    );

    expect(MarcadasResposta.parse(resposta.body).dados).toEqual({ marcadas: 2 });
    expect(await lidaEmDe(antiga)).not.toBeNull();
    expect(await lidaEmDe(recente)).not.toBeNull();
  });

  it('ate antes de todas: marca 0 e nada muda', async () => {
    const { empresa, usuarioId, sessao } = await cenario();
    const id = await gravarNotificacao({ usuarioId, organizacaoId: empresa, criadaEm: minutosAtras(5) });

    const resposta = await marcarTodas(app, { ate: '2000-01-01T00:00:00Z' }, { sessao });

    expect(resposta.status).toBe(200);
    expect(MarcadasResposta.parse(resposta.body).dados).toEqual({ marcadas: 0 });
    expect(await lidaEmDe(id)).toBeNull();
    expect(ContagemResposta.parse((await contar(app, sessao)).body).dados.naoLidas).toBe(1);
  });

  it('ate = criadaEm da mais recente listada (o que o painel manda): ela entra (inclusivo)', async () => {
    const { empresa, sessao, usuarioId } = await cenario();
    await destino.entregar(eventoDe(empresa, { usuarioIds: [usuarioId], tipo: 'aviso', titulo: 'Real' }));
    const [maisRecente] = ListaResposta.parse((await listar(app, sessao)).body).dados;
    if (maisRecente === undefined) throw new Error('notificação não gravada');

    const resposta = await marcarTodas(app, { ate: maisRecente.criadaEm }, { sessao });

    expect(MarcadasResposta.parse(resposta.body).dados).toEqual({ marcadas: 1 });
    expect(await lidaEmDe(maisRecente.id)).not.toBeNull();
  });

  it('ate com fuso diferente de UTC é o mesmo instante', async () => {
    const { usuarioId, sessao } = await cenario();
    const id = await gravarNotificacao({ usuarioId, criadaEm: new Date('2026-12-01T15:00:00.000Z') });

    const antes = await marcarTodas(app, { ate: '2026-12-01T11:59:59.999-03:00' }, { sessao });
    const exato = await marcarTodas(app, { ate: '2026-12-01T12:00:00.000-03:00' }, { sessao });

    expect(MarcadasResposta.parse(antes.body).dados.marcadas).toBe(0);
    expect(MarcadasResposta.parse(exato.body).dados.marcadas).toBe(1);
    expect(await lidaEmDe(id)).not.toBeNull();
  });
});

describe('S2.8 · admin da plataforma sem empresa ativa', () => {
  it('sem 2FA cadastrado na sessão: 403 em ler, contar e marcar; nada muda', async () => {
    const admin = await criarAdmin();
    const minha = await gravarNotificacao({ usuarioId: admin.id });
    const sessao = await entrar(app, admin.email);

    const respostas = [
      await listar(app, sessao),
      await contar(app, sessao),
      await marcarLida(app, minha, { sessao }),
      await marcarTodas(app, {}, { sessao }),
    ];

    expect(respostas.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    expect(respostas.map((r) => erroDe(r).codigo)).toEqual(Array(4).fill('segundo_fator_nao_cadastrado'));
    expect(await lidaEmDe(minha)).toBeNull();
  });

  it('lê, conta e marca só as dele; as sem empresa de outro usuário ficam intactas', async () => {
    const admin = await criarAdmin();
    const outro = await criarUsuario();
    const minha1 = await gravarNotificacao({ usuarioId: admin.id, criadaEm: minutosAtras(2) });
    const minha2 = await gravarNotificacao({ usuarioId: admin.id, criadaEm: minutosAtras(1) });
    const alheia = await gravarNotificacao({ usuarioId: outro.id });
    const sessao = await entrarComoAdmin(app, admin.email);

    const lista = await idsListados(sessao);
    const contagem = ContagemResposta.parse((await contar(app, sessao)).body).dados;
    const marcarAlheia = await marcarLida(app, alheia, { sessao });
    const uma = await marcarLida(app, minha1, { sessao });
    const todas = await marcarTodas(app, {}, { sessao });

    expect(sessao.me.organizacaoAtiva).toBeNull();
    expect(lista).toEqual([minha2, minha1]);
    expect(contagem).toEqual({ naoLidas: 2 });
    expect(marcarAlheia.status).toBe(404);
    expect(uma.status).toBe(200);
    expect(MarcadasResposta.parse(todas.body).dados).toEqual({ marcadas: 1 });
    expect(await lidaEmDe(minha2)).not.toBeNull();
    expect(await lidaEmDe(alheia)).toBeNull();
  });
});

let proximoId = BigInt(Date.now()) * 1000n;

function eventoDe(organizacaoId: string | null, payload: object): EventoDoOutbox {
  proximoId += 1n;
  return {
    id: proximoId,
    organizacaoId,
    tipo: EVENTO_NOTIFICAR,
    agregadoTipo: 'teste',
    agregadoId: novoUuidV7(),
    payload,
  };
}

async function quantasDe(usuarioIds: readonly string[]): Promise<number> {
  return banco.comSistema(async (tx) =>
    tx.notificacao.count({ where: { usuarioId: { in: [...usuarioIds] } } }),
  );
}

/** Empresa com `quantos` usuários de vínculo ativo. */
async function membros(quantos: number): Promise<{ empresa: string; usuarioIds: string[] }> {
  const empresa = await criarEmpresa();
  const usuarioIds: string[] = [];
  for (let i = 0; i < quantos; i += 1) {
    const usuario = await criarUsuario();
    await vincular(empresa, usuario.id);
    usuarioIds.push(usuario.id);
  }
  return { empresa, usuarioIds };
}

describe('S2.8 · consumidor notificacao.criar: lista de usuários', () => {
  it('usuarioIds vazio: o payload é recusado (mínimo 1) e nada é gravado', async () => {
    const { empresa } = await membros(0);

    await expect(
      destino.entregar(eventoDe(empresa, { usuarioIds: [], tipo: 'aviso', titulo: 'Vazio' })),
    ).rejects.toThrow(ErroPermanenteDoEvento);
  });

  it('todos sem vínculo ativo: nada é gravado e a entrega não falha (o evento não volta)', async () => {
    const empresa = await criarEmpresa();
    const estranho = await criarUsuario();

    await destino.entregar(
      eventoDe(empresa, { usuarioIds: [estranho.id], tipo: 'aviso', titulo: 'Ninguém' }),
    );

    expect(await quantasDe([estranho.id])).toBe(0);
  });

  it('evento sem empresa: descartado com log, sem gravar e sem falhar', async () => {
    const usuario = await criarUsuario();
    const evento = eventoDe(null, { usuarioIds: [usuario.id], tipo: 'aviso', titulo: 'Sem empresa' });

    await destino.entregar(evento);

    expect(await quantasDe([usuario.id])).toBe(0);
    expect(logs.some((linha) => linha.includes(evento.id.toString()) && linha.includes('sem empresa'))).toBe(
      true,
    );
  });

  it('o mesmo usuário repetido várias vezes: grava uma linha só', async () => {
    const { empresa, usuarioIds } = await membros(1);
    const repetido = Array.from({ length: 5 }, () => usuarioIds[0]);

    await destino.entregar(eventoDe(empresa, { usuarioIds: repetido, tipo: 'aviso', titulo: 'Repetido' }));

    expect(await quantasDe(usuarioIds)).toBe(1);
  });

  it('usuário inexistente ou com vínculo suspenso no meio: descartados; só o ativo recebe', async () => {
    const { empresa, usuarioIds } = await membros(1);
    const suspenso = await criarUsuario();
    await vincular(empresa, suspenso.id, { status: 'suspenso' });
    const inexistente = novoUuidV7();
    const payload = {
      usuarioIds: [...usuarioIds, suspenso.id, inexistente],
      tipo: 'aviso',
      titulo: 'Parcial',
    };

    await destino.entregar(eventoDe(empresa, payload));

    expect(await quantasDe(usuarioIds)).toBe(1);
    expect(await quantasDe([suspenso.id, inexistente])).toBe(0);
    const aviso = logs.find((linha) => linha.includes(inexistente));
    expect(aviso).toBeDefined();
    expect(aviso).toContain(suspenso.id);
    expect(aviso).toContain('"quantos":2');
  });

  it('usuarioId que não é UUID: recusado pelo payload, sem gravar', async () => {
    const { empresa, usuarioIds } = await membros(1);
    const payload = { usuarioIds: [...usuarioIds, 'nao-e-uuid'], tipo: 'aviso', titulo: 'Inválido' };

    await expect(destino.entregar(eventoDe(empresa, payload))).rejects.toThrow();
    expect(await quantasDe(usuarioIds)).toBe(0);
  });
});
