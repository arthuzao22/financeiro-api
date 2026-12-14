// S1.7 · POST /equipe/:id/suspender e /reativar (D32 (b), (d), (e), (h)): ativo ⇄ suspenso com a versao
// lida; suspender revoga as sessões do usuário nesta empresa (as de outras seguem); auditoria
// equipe.suspender/equipe.reativar (RN-18); último admin; corridas.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  criarEmpresa,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  sessoesDo,
  trocar,
} from '../../auth/__tests__/cenario-de-auth.js';
import { ROTA as ROTA_ORGANIZACAO } from '../../organizacoes/__tests__/cenario-de-organizacao.js';
import {
  alterar,
  auditoriasDoVinculo,
  cenario,
  contarAdminsAtivos,
  criarMembro,
  gravarVinculo,
  linhaDoVinculo,
  membroDe,
  reativar,
  suspender,
} from './cenario-de-equipe.js';

afterAll(encerrarTudo);

async function lerOrganizacao(app: Express, sid: string): Promise<number> {
  return (await request(app).get(ROTA_ORGANIZACAO).set('Cookie', `sid=${sid}`)).status;
}

describe('POST /equipe/:id/suspender', () => {
  it('RN-18: ativo → suspenso, versao +1, sessões na empresa revogadas e as de outra empresa seguem', async () => {
    const app = novaApp();
    const { empresa, ator, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa, { papel: 'financeiro' });
    const outra = await criarEmpresa();
    await gravarVinculo(outra, alvo.usuarioId, { papel: 'leitura' });
    const naEmpresa = await entrar(app, alvo.email);
    expect((await trocar(app, naEmpresa, empresa)).status).toBe(200);
    const naOutra = await entrar(app, alvo.email);
    expect((await trocar(app, naOutra, outra)).status).toBe(200);

    const resposta = await suspender(app, alvo.vinculoId, { sessao, corpo: { versao: 1 } });

    expect(resposta.status).toBe(200);
    expect(membroDe(resposta)).toMatchObject({
      id: alvo.vinculoId,
      status: 'suspenso',
      versao: 2,
      acoesPermitidas: ['alterar', 'reativar'],
    });
    const sessoes = await sessoesDo(alvo.usuarioId);
    const porEmpresa = (org: string): (Date | null)[] =>
      sessoes.filter((linha) => linha.organizacaoAtivaId === org).map((linha) => linha.revogadaEm);
    expect(porEmpresa(empresa)).toHaveLength(1);
    expect(porEmpresa(empresa).every((revogada) => revogada !== null)).toBe(true);
    expect(porEmpresa(outra)).toEqual([null]);
    expect(await lerOrganizacao(app, naEmpresa.sid)).toBe(401);
    expect(await lerOrganizacao(app, naOutra.sid)).toBe(200);
    expect(await auditoriasDoVinculo(alvo.vinculoId)).toEqual([
      {
        organizacaoId: empresa,
        usuarioId: ator.usuarioId,
        acao: 'equipe.suspender',
        entidadeTipo: 'organizacao_usuario',
        antes: { status: 'ativo', versao: 1 },
        depois: { status: 'suspenso', versao: 2, sessoesRevogadas: 1 },
      },
    ]);
  });

  it('sem sessão aberta: depois.sessoesRevogadas 0', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa);

    expect((await suspender(app, alvo.vinculoId, { sessao, corpo: { versao: 1 } })).status).toBe(200);

    const [auditoria] = await auditoriasDoVinculo(alvo.vinculoId, 'equipe.suspender');
    expect(auditoria?.depois).toMatchObject({ sessoesRevogadas: 0 });
  });

  it.each(['suspenso', 'convidado'] as const)('vínculo %s → 409 transicao_invalida', async (status) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa, { status });

    const resposta = await suspender(app, alvo.vinculoId, { sessao, corpo: { versao: 1 } });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('transicao_invalida');
    expect(await linhaDoVinculo(alvo.vinculoId)).toMatchObject({ status, versao: 1 });
    expect(await auditoriasDoVinculo(alvo.vinculoId)).toEqual([]);
  });

  it('o próprio vínculo → 422 proprio_vinculo', async () => {
    const app = novaApp();
    const { ator, sessao } = await cenario(app);
    const resposta = await suspender(app, ator.vinculoId, { sessao, corpo: { versao: 1 } });
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('proprio_vinculo');
  });

  it('versao errada → 409 estado_alterado', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa);
    const resposta = await suspender(app, alvo.vinculoId, { sessao, corpo: { versao: 2 } });
    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: 1 } });
  });

  it.each([
    ['sem versao', {}],
    ['campo extra', { versao: 1, motivo: 'x' }],
  ])('corpo %s → 400 validacao', async (_caso, corpo) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa);
    const resposta = await suspender(app, alvo.vinculoId, { sessao, corpo });
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });
});

describe('POST /equipe/:id/reativar', () => {
  it('RN-18: suspenso → ativo, versao +1, auditoria equipe.reativar, e o acesso volta', async () => {
    const app = novaApp();
    const { empresa, ator, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa, { papel: 'financeiro' });
    const antes = await entrar(app, alvo.email);
    expect((await suspender(app, alvo.vinculoId, { sessao, corpo: { versao: 1 } })).status).toBe(200);
    expect(await lerOrganizacao(app, antes.sid)).toBe(401);

    const resposta = await reativar(app, alvo.vinculoId, { sessao, corpo: { versao: 2 } });

    expect(resposta.status).toBe(200);
    expect(membroDe(resposta)).toMatchObject({
      status: 'ativo',
      versao: 3,
      acoesPermitidas: ['alterar', 'suspender'],
    });
    expect(await auditoriasDoVinculo(alvo.vinculoId, 'equipe.reativar')).toEqual([
      {
        organizacaoId: empresa,
        usuarioId: ator.usuarioId,
        acao: 'equipe.reativar',
        entidadeTipo: 'organizacao_usuario',
        antes: { status: 'suspenso', versao: 2 },
        depois: { status: 'ativo', versao: 3 },
      },
    ]);
    const depois = await entrar(app, alvo.email);
    expect(depois.me.organizacaoAtiva?.organizacaoId).toBe(empresa);
    expect(await lerOrganizacao(app, depois.sid)).toBe(200);
  });

  it.each(['ativo', 'convidado'] as const)('vínculo %s → 409 transicao_invalida', async (status) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa, { status });

    const resposta = await reativar(app, alvo.vinculoId, { sessao, corpo: { versao: 1 } });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('transicao_invalida');
    expect((await linhaDoVinculo(alvo.vinculoId)).status).toBe(status);
  });
});

describe('Último admin ao suspender (D32 (b))', () => {
  it('financeiro com a extra suspende o único admin → 422 ultimo_admin', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'financeiro', extras: ['equipe.gerenciar'] });
    const admin = await criarMembro(empresa, { papel: 'admin_empresa' });

    const resposta = await suspender(app, admin.vinculoId, { sessao, corpo: { versao: 1 } });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('ultimo_admin');
    expect(await linhaDoVinculo(admin.vinculoId)).toMatchObject({ status: 'ativo', versao: 1 });
  });

  it('admin com conta inativa não conta: suspender o outro admin → 422', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'financeiro', extras: ['equipe.gerenciar'] });
    await criarMembro(empresa, { papel: 'admin_empresa', ativo: false });
    const admin = await criarMembro(empresa, { papel: 'admin_empresa' });

    const resposta = await suspender(app, admin.vinculoId, { sessao, corpo: { versao: 1 } });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('ultimo_admin');
  });

  it('admin suspende outro admin quando ele mesmo continua → 200', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const outro = await criarMembro(empresa, { papel: 'admin_empresa' });
    expect((await suspender(app, outro.vinculoId, { sessao, corpo: { versao: 1 } })).status).toBe(200);
    expect(await contarAdminsAtivos(empresa)).toBe(1);
  });

  it('corrida: dois admins se suspendendo ao mesmo tempo → exatamente um sucesso e sobra 1 admin ativo', async () => {
    const app = novaApp();
    const um = await cenario(app);
    const dois = await criarMembro(um.empresa, { papel: 'admin_empresa' });
    const sessaoDois = await entrar(app, dois.email);

    const respostas = await Promise.all([
      suspender(app, dois.vinculoId, { sessao: um.sessao, corpo: { versao: 1 } }),
      suspender(app, um.ator.vinculoId, { sessao: sessaoDois, corpo: { versao: 1 } }),
    ]);

    const statuses = respostas.map((resposta) => resposta.status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(statuses.every((status) => [200, 401, 409, 422].includes(status))).toBe(true);
    expect(await contarAdminsAtivos(um.empresa)).toBe(1);
  });
});

describe('Corrida suspender × PATCH', () => {
  it('as duas com a mesma versao: uma 200 e a outra 409 estado_alterado; a versao sobe uma vez', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa);

    const [suspensao, alteracao] = await Promise.all([
      suspender(app, alvo.vinculoId, { sessao, corpo: { versao: 1 } }),
      alterar(app, alvo.vinculoId, { sessao, corpo: { versao: 1, papel: 'leitura' } }),
    ]);

    expect([suspensao.status, alteracao.status].sort()).toEqual([200, 409]);
    const perdedora = suspensao.status === 409 ? suspensao : alteracao;
    expect(erroDe(perdedora).codigo).toBe('estado_alterado');
    const linha = await linhaDoVinculo(alvo.vinculoId);
    expect(linha.versao).toBe(2);
    expect(await auditoriasDoVinculo(alvo.vinculoId)).toHaveLength(1);
  });
});
