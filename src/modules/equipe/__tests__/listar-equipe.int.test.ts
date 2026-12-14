// S1.7 · GET /equipe (D32): todos os vínculos da empresa ativa, mais recentes primeiro, por cursor
// sem repetir nem pular linha; do convidado só o e-mail (pela função equipe_emails_convidados).
import { afterAll, describe, expect, it } from 'vitest';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { Cursor } from '../../../shared/http/cursor.js';
import {
  banco,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  erroDe,
  novaApp,
} from '../../auth/__tests__/cenario-de-auth.js';
import { cenario, criarMembro, listaDe, listar, type Membro } from './cenario-de-equipe.js';

afterAll(encerrarTudo);

/** Vínculos gravados com o mesmo `created_at` em milissegundos (microssegundos diferentes ou iguais). */
async function vinculosNoMesmoMilissegundo(organizacaoId: string, quantos: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < quantos; i += 1) {
    const usuario = await criarUsuario();
    const id = novoUuidV7();
    const micros = String(100 + (i % 3)).padStart(3, '0');
    const instante = `2026-03-10 12:00:00.123${micros}+00`;
    await banco.comSistema(
      async (tx) => tx.$executeRaw`
        insert into organizacao_usuarios (id, organizacao_id, usuario_id, papel, status, created_at)
        values (${id}::uuid, ${organizacaoId}::uuid, ${usuario.id}::uuid, 'leitura', 'ativo', ${instante}::timestamptz)`,
    );
    ids.push(id);
  }
  return ids;
}

describe('GET /equipe: paginação por cursor', () => {
  it('páginas de 2 percorrem todos os vínculos sem repetir nem pular, inclusive no mesmo milissegundo', async () => {
    const app = novaApp();
    const { empresa, ator, sessao } = await cenario(app);
    const mesmos = await vinculosNoMesmoMilissegundo(empresa, 7);

    const vistos: Membro[] = [];
    let cursor: string | null = null;
    for (let pagina = 0; pagina < 10; pagina += 1) {
      const resposta = await listar(app, sessao, { limite: 2, ...(cursor === null ? {} : { cursor }) });
      expect(resposta.status).toBe(200);
      const corpo = listaDe(resposta);
      expect(corpo.dados.length).toBeLessThanOrEqual(2);
      vistos.push(...corpo.dados);
      cursor = corpo.meta.proximoCursor;
      if (cursor === null) break;
    }

    const ids = vistos.map((membro) => membro.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual([ator.vinculoId, ...mesmos].sort());
    expect(ids[0]).toBe(ator.vinculoId);
    const ordenados = [...mesmos].sort().reverse();
    expect(ids.slice(1)).toEqual(ordenados);
  });

  it('a última página traz meta.proximoCursor null', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const corpo = listaDe(await listar(app, sessao, { limite: 5 }));
    expect(corpo.dados).toHaveLength(1);
    expect(corpo.meta.proximoCursor).toBeNull();
  });

  it.each([
    ['texto qualquer', 'abc'],
    [
      'base64 de JSON sem id',
      Buffer.from(JSON.stringify({ criadoEm: '2026-01-01T00:00:00.000Z' })).toString('base64url'),
    ],
    [
      'id fora do formato',
      Buffer.from(JSON.stringify({ criadoEm: '2026-01-01T00:00:00.000Z', id: 'x' })).toString('base64url'),
    ],
  ])('cursor inválido (%s) → 400 cursor_invalido', async (_caso, cursor) => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const resposta = await listar(app, sessao, { cursor });
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('cursor_invalido');
  });

  it.each([
    ['query desconhecida', { status: 'ativo' }],
    ['limite 0', { limite: 0 }],
    ['limite acima de 200', { limite: 201 }],
  ])('%s → 400 validacao', async (_caso, query) => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const resposta = await listar(app, sessao, query);
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });

  it('cursor de outra empresa não revela nada: só continua na empresa ativa', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const b = await criarEmpresa();
    const deB = await criarMembro(b);
    const cursor = Cursor.codificar({ criadoEm: new Date(Date.now() + 60_000), id: deB.vinculoId });

    const corpo = listaDe(await listar(app, sessao, { cursor }));

    expect(corpo.dados.map((membro) => membro.id)).not.toContain(deB.vinculoId);
    expect(corpo.dados.every((membro) => membro.id !== deB.vinculoId)).toBe(true);
    expect(empresa).not.toBe(b);
  });
});

describe('GET /equipe: o que cada linha mostra', () => {
  it('convidado: usuarioId e nome null, e-mail preenchido pela função; ativo e suspenso com nome e e-mail', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const convidado = await criarMembro(empresa, { status: 'convidado' });
    const ativo = await criarMembro(empresa, { status: 'ativo' });
    const suspenso = await criarMembro(empresa, { status: 'suspenso' });

    const { dados } = listaDe(await listar(app, sessao));
    const porId = new Map(dados.map((membro) => [membro.id, membro]));

    expect(porId.get(convidado.vinculoId)).toMatchObject({
      usuarioId: null,
      nome: null,
      email: convidado.email,
      status: 'convidado',
    });
    expect(porId.get(ativo.vinculoId)).toMatchObject({
      usuarioId: ativo.usuarioId,
      nome: 'Usuário Teste',
      email: ativo.email,
      status: 'ativo',
    });
    expect(porId.get(suspenso.vinculoId)).toMatchObject({
      usuarioId: suspenso.usuarioId,
      nome: 'Usuário Teste',
      status: 'suspenso',
    });
  });

  it('acoesPermitidas pelo status, e vazia no próprio vínculo', async () => {
    const app = novaApp();
    const { empresa, ator, sessao } = await cenario(app);
    const convidado = await criarMembro(empresa, { status: 'convidado' });
    const ativo = await criarMembro(empresa, { status: 'ativo' });
    const suspenso = await criarMembro(empresa, { status: 'suspenso' });

    const { dados } = listaDe(await listar(app, sessao));
    const acoes = new Map(dados.map((membro) => [membro.id, membro.acoesPermitidas]));

    expect(acoes.get(convidado.vinculoId)).toEqual(['alterar']);
    expect(acoes.get(ativo.vinculoId)).toEqual(['alterar', 'suspender']);
    expect(acoes.get(suspenso.vinculoId)).toEqual(['alterar', 'reativar']);
    expect(acoes.get(ator.vinculoId)).toEqual([]);
  });

  it('isolamento: nunca traz vínculo de B, nem o convidado de B', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const b = await criarEmpresa();
    const deB = [await criarMembro(b), await criarMembro(b, { status: 'convidado' })];
    const deA = await criarMembro(empresa);

    const { dados } = listaDe(await listar(app, sessao));
    const ids = dados.map((membro) => membro.id);
    const emails = dados.map((membro) => membro.email);

    expect(ids).toContain(deA.vinculoId);
    for (const membro of deB) {
      expect(ids).not.toContain(membro.vinculoId);
      expect(emails).not.toContain(membro.email);
    }
  });

  it('DTO: só os campos do contrato (sem senha, sem organizacaoId, sem datas internas)', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const resposta = await listar(app, sessao);
    const [membro] = listaDe(resposta).dados;
    expect(Object.keys(membro ?? {}).sort()).toEqual(
      [
        'id',
        'usuarioId',
        'nome',
        'email',
        'papel',
        'status',
        'permissoesExtra',
        'permissoesNegadas',
        'versao',
        'criadoEm',
        'acoesPermitidas',
      ].sort(),
    );
    expect(JSON.stringify(resposta.body)).not.toContain('senha');
  });
});
