// S1.7 · PATCH /equipe/:id (D32 (b), (c), (f), (h), (k)): papel, extras e negadas de outro membro com a
// versao lida; sem mudança não grava; auditoria equipe.alterar só com o que mudou (RN-18); teto de
// concessão e regra do último admin.
import { afterAll, describe, expect, it } from 'vitest';
import { encerrarTudo, entrar, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import {
  alterar,
  auditoriasDoVinculo,
  cenario,
  criarMembro,
  linhaDoVinculo,
  listar,
  membroDe,
} from './cenario-de-equipe.js';

afterAll(encerrarTudo);

describe('PATCH /equipe/:id: caminho feliz e auditoria', () => {
  it('RN-18: troca papel e listas, versao +1, auditoria só com os campos alterados mais a versao', async () => {
    const app = novaApp();
    const { empresa, ator, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa, { papel: 'operador', extras: ['dre.ver'] });

    const resposta = await alterar(app, alvo.vinculoId, {
      sessao,
      corpo: { versao: 1, papel: 'leitura', permissoesNegadas: ['auditoria.ver'] },
    });

    expect(resposta.status).toBe(200);
    expect(membroDe(resposta)).toMatchObject({
      id: alvo.vinculoId,
      usuarioId: alvo.usuarioId,
      papel: 'leitura',
      permissoesExtra: ['dre.ver'],
      permissoesNegadas: ['auditoria.ver'],
      versao: 2,
    });
    expect(await linhaDoVinculo(alvo.vinculoId)).toMatchObject({ papel: 'leitura', versao: 2 });
    expect(await auditoriasDoVinculo(alvo.vinculoId)).toEqual([
      {
        organizacaoId: empresa,
        usuarioId: ator.usuarioId,
        acao: 'equipe.alterar',
        entidadeTipo: 'organizacao_usuario',
        antes: { papel: 'operador', permissoesNegadas: [], versao: 1 },
        depois: { papel: 'leitura', permissoesNegadas: ['auditoria.ver'], versao: 2 },
      },
    ]);
  });

  it('sem mudança real (a mesma lista em outra ordem) → 200, mesma versao, sem auditoria', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa, { extras: ['dre.ver', 'fluxo.ver'] });

    const resposta = await alterar(app, alvo.vinculoId, {
      sessao,
      corpo: { versao: 1, papel: 'operador', permissoesExtra: ['dre.ver', 'fluxo.ver'].reverse() },
    });

    expect(resposta.status).toBe(200);
    expect(membroDe(resposta).versao).toBe(1);
    expect((await linhaDoVinculo(alvo.vinculoId)).versao).toBe(1);
    expect(await auditoriasDoVinculo(alvo.vinculoId)).toEqual([]);
  });

  it('a lista é gravada na ordem do catálogo', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa);

    const resposta = await alterar(app, alvo.vinculoId, {
      sessao,
      corpo: { versao: 1, permissoesExtra: ['dre.ver', 'cadastros.gerenciar'] },
    });

    expect(membroDe(resposta).permissoesExtra).toEqual(['cadastros.gerenciar', 'dre.ver']);
    expect((await linhaDoVinculo(alvo.vinculoId)).permissoesExtra).toEqual([
      'cadastros.gerenciar',
      'dre.ver',
    ]);
  });

  it('a permissão nova vale na requisição seguinte do membro (extra dada e depois negada)', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa, { papel: 'leitura' });
    const doAlvo = await entrar(app, alvo.email);
    expect((await listar(app, doAlvo)).status).toBe(403);

    expect(
      (
        await alterar(app, alvo.vinculoId, {
          sessao,
          corpo: { versao: 1, permissoesExtra: ['equipe.gerenciar'] },
        })
      ).status,
    ).toBe(200);
    expect((await listar(app, doAlvo)).status).toBe(200);

    expect(
      (
        await alterar(app, alvo.vinculoId, {
          sessao,
          corpo: { versao: 2, permissoesExtra: [], permissoesNegadas: ['titulos.ver'] },
        })
      ).status,
    ).toBe(200);
    expect((await listar(app, doAlvo)).status).toBe(403);
  });

  it('alterar o convidado devolve o e-mail convidado, como a listagem', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const convidado = await criarMembro(empresa, { status: 'convidado' });

    const resposta = await alterar(app, convidado.vinculoId, {
      sessao,
      corpo: { versao: 1, papel: 'leitura' },
    });

    expect(resposta.status).toBe(200);
    expect(membroDe(resposta)).toMatchObject({ usuarioId: null, nome: null, status: 'convidado' });
  });

  it('PATCH do convidado devolve o e-mail pela função, como a listagem', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const convidado = await criarMembro(empresa, { status: 'convidado' });

    const resposta = await alterar(app, convidado.vinculoId, {
      sessao,
      corpo: { versao: 1, papel: 'leitura' },
    });

    expect(membroDe(resposta).email).toBe(convidado.email);
  });
});

describe('PATCH /equipe/:id: recusas', () => {
  it('o próprio vínculo → 422 proprio_vinculo', async () => {
    const app = novaApp();
    const { ator, sessao } = await cenario(app);
    const resposta = await alterar(app, ator.vinculoId, { sessao, corpo: { versao: 1, papel: 'leitura' } });
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('proprio_vinculo');
    expect((await linhaDoVinculo(ator.vinculoId)).papel).toBe('admin_empresa');
  });

  it('versao errada → 409 estado_alterado com a versao atual', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa);

    const resposta = await alterar(app, alvo.vinculoId, { sessao, corpo: { versao: 7, papel: 'leitura' } });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: 1 } });
    expect((await linhaDoVinculo(alvo.vinculoId)).papel).toBe('operador');
  });

  it.each([
    ['só versao', { versao: 1 }],
    ['sem versao', { papel: 'leitura' }],
    ['versao 0', { versao: 0, papel: 'leitura' }],
    ['campo extra (status)', { versao: 1, status: 'ativo' }],
    ['papel inválido', { versao: 1, papel: 'dono' }],
    ['permissão de grupo', { versao: 1, permissoesExtra: ['grupo.intragrupo.operar'] }],
    ['permissão repetida', { versao: 1, permissoesNegadas: ['dre.ver', 'dre.ver'] }],
    ['a mesma nas duas listas', { versao: 1, permissoesExtra: ['dre.ver'], permissoesNegadas: ['dre.ver'] }],
  ])('%s → 400 validacao', async (_caso, corpo) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa);

    const resposta = await alterar(app, alvo.vinculoId, { sessao, corpo });

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect((await linhaDoVinculo(alvo.vinculoId)).versao).toBe(1);
  });

  it('negada que colide com a extra gravada → 400 validacao (permissoesNegadas)', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa, { extras: ['dre.ver'] });

    const resposta = await alterar(app, alvo.vinculoId, {
      sessao,
      corpo: { versao: 1, permissoesNegadas: ['dre.ver'] },
    });

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(await auditoriasDoVinculo(alvo.vinculoId)).toEqual([]);
  });

  it('mesma chave e corpo → replay; outro corpo → 409 idempotencia_conflito; uma auditoria só', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa);
    const pedido = { sessao, chave: `equipe-${alvo.vinculoId}`, corpo: { versao: 1, papel: 'leitura' } };

    const primeira = await alterar(app, alvo.vinculoId, pedido);
    const segunda = await alterar(app, alvo.vinculoId, pedido);
    const conflito = await alterar(app, alvo.vinculoId, {
      ...pedido,
      corpo: { versao: 1, papel: 'aprovador' },
    });

    expect(primeira.status).toBe(200);
    expect(segunda.headers['idempotent-replayed']).toBe('true');
    expect(segunda.body).toEqual(primeira.body);
    expect(conflito.status).toBe(409);
    expect(erroDe(conflito).codigo).toBe('idempotencia_conflito');
    expect(await auditoriasDoVinculo(alvo.vinculoId)).toHaveLength(1);
  });
});

describe('PATCH /equipe/:id: teto de concessão (D32 (k))', () => {
  const comExtra = { papel: 'financeiro', extras: ['equipe.gerenciar'] } as const;

  it.each([
    ['papel admin_empresa', { papel: 'admin_empresa' }, { papel: 'admin_empresa' }],
    [
      'extra equipe.gerenciar',
      { permissoesExtra: ['equipe.gerenciar'] },
      { permissoes: ['equipe.gerenciar'] },
    ],
    [
      'extra organizacao.gerenciar',
      { permissoesExtra: ['organizacao.gerenciar'] },
      { permissoes: ['organizacao.gerenciar'] },
    ],
    ['extra que ele não tem', { permissoesExtra: ['auditoria.ver'] }, { permissoes: ['auditoria.ver'] }],
  ])('financeiro com a extra: %s → 422 concessao_acima_do_proprio', async (_caso, mudanca, detalhes) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: comExtra.papel, extras: [...comExtra.extras] });
    const alvo = await criarMembro(empresa, { papel: 'leitura' });

    const resposta = await alterar(app, alvo.vinculoId, { sessao, corpo: { versao: 1, ...mudanca } });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({ codigo: 'concessao_acima_do_proprio', detalhes });
    expect(await linhaDoVinculo(alvo.vinculoId)).toMatchObject({ papel: 'leitura', versao: 1 });
  });

  it('admin com uma permissão negada não a concede → 422', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { negadas: ['conciliacao.desfazer'] });
    const alvo = await criarMembro(empresa);

    const resposta = await alterar(app, alvo.vinculoId, {
      sessao,
      corpo: { versao: 1, permissoesExtra: ['conciliacao.desfazer'] },
    });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).detalhes).toEqual({ permissoes: ['conciliacao.desfazer'] });
  });

  it('uma extra reservada já gravada continua quando o não-admin edita outro campo', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'financeiro', extras: ['equipe.gerenciar'] });
    const alvo = await criarMembro(empresa, { papel: 'leitura', extras: ['organizacao.gerenciar'] });

    const soPapel = await alterar(app, alvo.vinculoId, { sessao, corpo: { versao: 1, papel: 'operador' } });
    const mesmaLista = await alterar(app, alvo.vinculoId, {
      sessao,
      corpo: { versao: 2, permissoesExtra: ['organizacao.gerenciar', 'dre.ver'] },
    });

    expect(soPapel.status).toBe(200);
    expect(mesmaLista.status).toBe(200);
    expect(await linhaDoVinculo(alvo.vinculoId)).toMatchObject({
      papel: 'operador',
      permissoesExtra: ['organizacao.gerenciar', 'dre.ver'],
      versao: 3,
    });
  });

  it('o não-admin pode retirar uma extra reservada (retirar não é conceder)', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: 'financeiro', extras: ['equipe.gerenciar'] });
    const alvo = await criarMembro(empresa, { papel: 'leitura', extras: ['organizacao.gerenciar'] });

    const resposta = await alterar(app, alvo.vinculoId, {
      sessao,
      corpo: { versao: 1, permissoesExtra: [] },
    });

    expect(resposta.status).toBe(200);
    expect((await linhaDoVinculo(alvo.vinculoId)).permissoesExtra).toEqual([]);
  });
});

describe('PATCH /equipe/:id: último admin (D32 (b))', () => {
  const ator = { papel: 'financeiro', extras: ['equipe.gerenciar'] } as const;

  it.each([
    ['rebaixar o papel', { papel: 'financeiro' }],
    ['negar equipe.gerenciar', { permissoesNegadas: ['equipe.gerenciar'] }],
  ])('%s do único admin → 422 ultimo_admin', async (_caso, mudanca) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: ator.papel, extras: [...ator.extras] });
    const admin = await criarMembro(empresa, { papel: 'admin_empresa' });

    const resposta = await alterar(app, admin.vinculoId, { sessao, corpo: { versao: 1, ...mudanca } });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('ultimo_admin');
    expect(await linhaDoVinculo(admin.vinculoId)).toMatchObject({
      papel: 'admin_empresa',
      permissoesNegadas: [],
      versao: 1,
    });
  });

  it('negar outra permissão do único admin passa', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: ator.papel, extras: [...ator.extras] });
    const admin = await criarMembro(empresa, { papel: 'admin_empresa' });

    const resposta = await alterar(app, admin.vinculoId, {
      sessao,
      corpo: { versao: 1, permissoesNegadas: ['dre.ver'] },
    });

    expect(resposta.status).toBe(200);
  });

  it('admin com a conta inativa não conta como admin: rebaixar o outro → 422', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: ator.papel, extras: [...ator.extras] });
    await criarMembro(empresa, { papel: 'admin_empresa', ativo: false });
    const admin = await criarMembro(empresa, { papel: 'admin_empresa' });

    const resposta = await alterar(app, admin.vinculoId, { sessao, corpo: { versao: 1, papel: 'leitura' } });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('ultimo_admin');
  });

  it('com outro admin efetivo, rebaixar passa', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: ator.papel, extras: [...ator.extras] });
    await criarMembro(empresa, { papel: 'admin_empresa' });
    const admin = await criarMembro(empresa, { papel: 'admin_empresa' });

    const resposta = await alterar(app, admin.vinculoId, { sessao, corpo: { versao: 1, papel: 'leitura' } });

    expect(resposta.status).toBe(200);
  });

  it('admin suspenso ou com equipe.gerenciar negada não conta como o outro admin', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel: ator.papel, extras: [...ator.extras] });
    await criarMembro(empresa, { papel: 'admin_empresa', status: 'suspenso' });
    await criarMembro(empresa, { papel: 'admin_empresa', negadas: ['equipe.gerenciar'] });
    const admin = await criarMembro(empresa, { papel: 'admin_empresa' });

    const resposta = await alterar(app, admin.vinculoId, { sessao, corpo: { versao: 1, papel: 'leitura' } });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('ultimo_admin');
  });
});
