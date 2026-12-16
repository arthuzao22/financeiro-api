// S2.6 · bordas das assinaturas da plataforma (D39) no Postgres real: idempotência, validação
// (400), regras do POST (422/409), encerramento (D39 2, L3), 403 em todas as rotas e auditoria.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  assinar,
  auditoriasDo,
  criarEmpresa,
  criarGrupo,
  criarPlano,
  criarUsuario,
  encerrarAssinatura,
  encerrarTudo,
  entrar,
  erroDe,
  mudarStatusDaEmpresa,
  novaApp,
  type LinhaAuditoria,
  type SessaoWeb,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import {
  criarAdmin,
  encerrarDono,
  entrarComoAdmin,
} from '../../plataforma/__tests__/cenario-de-plataforma.js';
import {
  assinaturaDe,
  desativarPlano,
  hoje,
  historicoDe,
  inativarGrupo,
  type OpcoesDoPost,
  PLATAFORMA,
  postar as postarComo,
} from './cenario-de-assinaturas.js';

let app: Express;
let admin: SessaoWeb;
let adminId: string;
let planoId: string;

function postar(caminho: string, corpo: object, opcoes: OpcoesDoPost = {}): request.Test {
  return postarComo(app, admin, { caminho, corpo, ...opcoes });
}

async function novaEmpresa(): Promise<string> {
  return `/organizacoes/${await criarEmpresa()}/assinaturas`;
}

async function auditoriasDaAssinatura(acao: string, id: string): Promise<LinhaAuditoria[]> {
  return (await auditoriasDo(adminId, acao)).filter((linha) => linha.entidadeId === id);
}

beforeAll(async () => {
  app = novaApp();
  const usuario = await criarAdmin();
  adminId = usuario.id;
  admin = await entrarComoAdmin(app, usuario.email);
  planoId = await criarPlano(['dre']);
});

afterAll(async () => {
  await encerrarDono();
  await encerrarTudo();
});

describe('Idempotency-Key no POST das assinaturas (S2.6)', () => {
  it('mesma chave e mesmo corpo → replay da mesma resposta; uma versão e uma auditoria só', async () => {
    const caminho = await novaEmpresa();
    const chave = `chave-${novoUuidV7()}`;
    const corpo = { planoId, mensalidade: '120.00' };
    const primeira = await postar(caminho, corpo, { chave });
    const segunda = await postar(caminho, corpo, { chave });
    const criada = assinaturaDe(primeira);
    expect(segunda.status).toBe(200);
    expect(segunda.headers['idempotent-replayed']).toBe('true');
    expect(segunda.body).toEqual(primeira.body);
    const { historico } = await historicoDe(app, admin, caminho);
    expect(historico.map((a) => [a.id, a.versao])).toEqual([[criada.id, 1]]);
    expect(await auditoriasDaAssinatura('plataforma.assinatura.criada', criada.id)).toHaveLength(1);
    expect(await auditoriasDaAssinatura('plataforma.assinatura.alterada', criada.id)).toEqual([]);
  });

  it('mesma chave com outro corpo → 409 idempotencia_conflito, sem trocar as condições', async () => {
    const caminho = await novaEmpresa();
    const chave = `chave-${novoUuidV7()}`;
    const criada = assinaturaDe(await postar(caminho, { planoId, mensalidade: '120.00' }, { chave }));
    const conflito = await postar(caminho, { planoId, mensalidade: '130.00' }, { chave });
    expect(conflito.status).toBe(409);
    expect(erroDe(conflito).codigo).toBe('idempotencia_conflito');
    const { historico } = await historicoDe(app, admin, caminho);
    expect(historico).toEqual([expect.objectContaining({ id: criada.id, mensalidade: '120.00', versao: 1 })]);
  });

  it('encerrar: replay devolve a mesma resposta e audita uma vez só', async () => {
    const caminho = await novaEmpresa();
    const criada = assinaturaDe(await postar(caminho, { planoId }));
    const chave = `chave-${novoUuidV7()}`;
    const primeira = await postar(`${caminho}/encerrar`, {}, { chave });
    const segunda = await postar(`${caminho}/encerrar`, {}, { chave });
    expect(assinaturaDe(primeira).vigenteAte).toBe(hoje().paraTexto());
    expect(segunda.headers['idempotent-replayed']).toBe('true');
    expect(segunda.body).toEqual(primeira.body);
    expect(await auditoriasDaAssinatura('plataforma.assinatura.encerrada', criada.id)).toHaveLength(1);
  });
});

describe('POST .../assinaturas: validação (400)', () => {
  it.each([
    ['campo desconhecido', { valor: '10.00' }],
    ['diaVencimento 0', { diaVencimento: 0 }],
    ['diaVencimento 29', { diaVencimento: 29 }],
    ['diaVencimento não inteiro', { diaVencimento: 10.5 }],
    ['mensalidade negativa', { mensalidade: '-1.00' }],
    ['mensalidade com 3 casas', { mensalidade: '1.001' }],
    ['mensalidade como número', { mensalidade: 10 }],
    ['módulo sempre ativo em modulosExtra', { modulosExtra: ['nucleo'] }],
    ['módulo da plataforma (assinaturas) em modulosExtra', { modulosExtra: ['assinaturas'] }],
    ['módulo fora do catálogo', { modulosExtra: ['inexistente'] }],
    ['vigenteDe fora do formato', { vigenteDe: '15/12/2026' }],
  ])('%s → 400 e nada gravado', async (_nome, extra) => {
    const caminho = await novaEmpresa();
    const resposta = await postar(caminho, { planoId, ...extra });
    expect(resposta.status).toBe(400);
    expect((await historicoDe(app, admin, caminho)).historico).toEqual([]);
  });

  it('encerrar com campo desconhecido → 400', async () => {
    const caminho = await novaEmpresa();
    assinaturaDe(await postar(caminho, { planoId }));
    expect((await postar(`${caminho}/encerrar`, { motivo: 'x' })).status).toBe(400);
  });

  it('mensalidade "0.00" e diaVencimento 1 e 28 são aceitos', async () => {
    const caminho = await novaEmpresa();
    const gratis = assinaturaDe(await postar(caminho, { planoId, mensalidade: '0.00', diaVencimento: 1 }));
    expect(gratis).toMatchObject({ mensalidade: '0.00', diaVencimento: 1 });
    const ultimoDia = assinaturaDe(await postar(caminho, { planoId, diaVencimento: 28 }));
    expect(ultimoDia).toMatchObject({ diaVencimento: 28, mensalidade: '99.90', versao: 2 });
  });
});

describe('POST .../assinaturas: regras (422 e 409)', () => {
  it('vigenteDe antes do início da última versão → 409 vigencia_retroativa, nada muda', async () => {
    const caminho = await novaEmpresa();
    const futura = hoje().somarDias(40).paraTexto();
    const agendada = assinaturaDe(await postar(caminho, { planoId, vigenteDe: futura }));
    const resposta = await postar(caminho, { planoId, vigenteDe: hoje().somarDias(10).paraTexto() });
    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'vigencia_retroativa',
      detalhes: { ultimaVigenteDe: futura },
    });
    const { historico } = await historicoDe(app, admin, caminho);
    expect(historico).toEqual([expect.objectContaining({ id: agendada.id, vigenteAte: null, versao: 1 })]);
  });

  it('L2: plano inativo → 422 plano_inativo na primeira assinatura e na troca de plano', async () => {
    const inativo = await criarPlano(['dre']);
    await desativarPlano(inativo);
    const caminho = await novaEmpresa();
    const primeira = await postar(caminho, { planoId: inativo });
    expect(primeira.status).toBe(422);
    expect(erroDe(primeira).codigo).toBe('plano_inativo');

    assinaturaDe(await postar(caminho, { planoId }));
    const troca = await postar(caminho, { planoId: inativo });
    expect(troca.status).toBe(422);
    expect(erroDe(troca).codigo).toBe('plano_inativo');
    const proxima = await postar(caminho, { planoId: inativo, vigenteDe: hoje().somarDias(5).paraTexto() });
    expect(proxima.status).toBe(422);
  });

  it('L2: mesmo plano já inativo, só mudando condições ou abrindo nova vigência → 200', async () => {
    const plano = await criarPlano(['dre']);
    const caminho = await novaEmpresa();
    const criada = assinaturaDe(await postar(caminho, { planoId: plano }));
    await desativarPlano(plano);
    const alterada = assinaturaDe(await postar(caminho, { planoId: plano, mensalidade: '80.00' }));
    expect(alterada).toMatchObject({ id: criada.id, mensalidade: '80.00', versao: 2 });
    const vigenteDe = hoje().somarDias(5).paraTexto();
    const nova = assinaturaDe(await postar(caminho, { planoId: plano, vigenteDe }));
    expect(nova).toMatchObject({ plano: { id: plano }, vigenteDe, versao: 1 });
  });

  it('L5: módulo extra que já está no plano → 422 modulo_ja_no_plano', async () => {
    const caminho = await novaEmpresa();
    const resposta = await postar(caminho, { planoId, modulosExtra: ['fluxo_de_caixa', 'dre'] });
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({ codigo: 'modulo_ja_no_plano', detalhes: { modulos: ['dre'] } });
    expect((await historicoDe(app, admin, caminho)).historico).toEqual([]);
  });

  it('extras repetidos são descartados e saem na ordem do catálogo', async () => {
    const caminho = await novaEmpresa();
    const corpo = { planoId, modulosExtra: ['grupos', 'fluxo_de_caixa', 'grupos'] };
    const criada = assinaturaDe(await postar(caminho, corpo));
    expect(criada.modulosExtra).toEqual(['fluxo_de_caixa', 'grupos']);
  });

  it.each(['suspensa', 'pendente', 'rejeitada'] as const)(
    'empresa %s → 409 organizacao_nao_ativa',
    async (status) => {
      const empresa = await criarEmpresa();
      await mudarStatusDaEmpresa(empresa, status);
      const resposta = await postar(`/organizacoes/${empresa}/assinaturas`, { planoId });
      expect(resposta.status).toBe(409);
      expect(erroDe(resposta)).toMatchObject({ codigo: 'organizacao_nao_ativa', detalhes: { status } });
    },
  );

  it('grupo inativo → 409 grupo_inativo; empresa ou grupo inexistente → 404', async () => {
    const { grupoId } = await criarGrupo();
    await inativarGrupo(grupoId);
    const resposta = await postar(`/grupos/${grupoId}/assinaturas`, { planoId });
    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('grupo_inativo');
    expect((await postar(`/grupos/${novoUuidV7()}/assinaturas`, { planoId })).status).toBe(404);
    expect((await postar(`/organizacoes/${novoUuidV7()}/assinaturas`, { planoId })).status).toBe(404);
  });

  it('RN-23: empresa de grupo inativo com assinatura pode ter a própria (o grupo não a cobre)', async () => {
    const { grupoId, titularId } = await criarGrupo();
    assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId }));
    await inativarGrupo(grupoId);
    const propria = assinaturaDe(await postar(`/organizacoes/${titularId}/assinaturas`, { planoId }));
    expect(propria).toMatchObject({ titular: 'empresa', organizacaoId: titularId });
  });

  it('T2: grupo com assinatura agendada; própria em aberto desde hoje cruza → 409 empresa_coberta_pelo_grupo', async () => {
    const { grupoId, titularId } = await criarGrupo();
    const inicioDoGrupo = hoje().somarDias(60).paraTexto();
    assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId, vigenteDe: inicioDoGrupo }));
    const resposta = await postar(`/organizacoes/${titularId}/assinaturas`, { planoId });
    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('empresa_coberta_pelo_grupo');
  });
});

describe('POST .../assinaturas/encerrar (D39 2, L3)', () => {
  it('ate no passado → 422 encerramento_invalido, nada muda', async () => {
    const caminho = await novaEmpresa();
    const criada = assinaturaDe(await postar(caminho, { planoId }));
    const resposta = await postar(`${caminho}/encerrar`, { ate: hoje().somarDias(-1).paraTexto() });
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('encerramento_invalido');
    const { historico } = await historicoDe(app, admin, caminho);
    expect(historico).toEqual([expect.objectContaining({ id: criada.id, vigenteAte: null, versao: 1 })]);
  });

  it('ate antes do início de uma agendada → 422 encerramento_invalido', async () => {
    const caminho = await novaEmpresa();
    assinaturaDe(await postar(caminho, { planoId, vigenteDe: hoje().somarDias(10).paraTexto() }));
    const resposta = await postar(`${caminho}/encerrar`, { ate: hoje().somarDias(5).paraTexto() });
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('encerramento_invalido');
  });

  it('sem assinatura, ou só com uma já encerrada → 409 sem_assinatura_vigente', async () => {
    const vazia = await novaEmpresa();
    const semNenhuma = await postar(`${vazia}/encerrar`, {});
    expect(semNenhuma.status).toBe(409);
    expect(erroDe(semNenhuma).codigo).toBe('sem_assinatura_vigente');

    const empresa = await criarEmpresa();
    await encerrarAssinatura(await assinar({ organizacaoId: empresa }, { modulos: ['dre'] }));
    const encerrada = await postar(`/organizacoes/${empresa}/assinaturas/encerrar`, {});
    expect(encerrada.status).toBe(409);
    expect(erroDe(encerrada).codigo).toBe('sem_assinatura_vigente');
  });

  it('L3: com fim definido só aceita antecipar; postergar ou repetir → 409 transicao_invalida', async () => {
    const caminho = await novaEmpresa();
    const criada = assinaturaDe(await postar(caminho, { planoId }));
    const em20 = hoje().somarDias(20).paraTexto();
    expect(assinaturaDe(await postar(`${caminho}/encerrar`, { ate: em20 })).vigenteAte).toBe(em20);

    for (const ate of [hoje().somarDias(30).paraTexto(), em20]) {
      const resposta = await postar(`${caminho}/encerrar`, { ate });
      expect(resposta.status).toBe(409);
      expect(erroDe(resposta).codigo).toBe('transicao_invalida');
    }
    const em5 = hoje().somarDias(5).paraTexto();
    const antecipada = assinaturaDe(await postar(`${caminho}/encerrar`, { ate: em5 }));
    expect(antecipada).toMatchObject({ id: criada.id, vigenteAte: em5, versao: 3 });
    expect(await auditoriasDaAssinatura('plataforma.assinatura.encerrada', criada.id)).toEqual([
      expect.objectContaining({
        antes: { vigenteAte: null },
        depois: { vigenteAte: em20, motivo: 'manual' },
      }),
      expect.objectContaining({ antes: { vigenteAte: em20 }, depois: { vigenteAte: em5, motivo: 'manual' } }),
    ]);
  });

  it('encerrar a assinatura do grupo audita sem empresa e com o grupoId', async () => {
    const { grupoId } = await criarGrupo();
    const doGrupo = assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId }));
    const encerrada = assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas/encerrar`, {}));
    expect(encerrada).toMatchObject({ id: doGrupo.id, vigenteAte: hoje().paraTexto() });
    expect(await auditoriasDaAssinatura('plataforma.assinatura.encerrada', doGrupo.id)).toEqual([
      expect.objectContaining({
        organizacaoId: null,
        depois: { grupoId, vigenteAte: hoje().paraTexto(), motivo: 'manual' },
      }),
    ]);
  });
});

describe('403 para quem não é admin da plataforma, em todas as rotas', () => {
  const ROTAS = [
    { nome: 'GET organizacoes', metodo: 'get', titular: 'organizacoes', sufixo: '' },
    { nome: 'POST organizacoes', metodo: 'post', titular: 'organizacoes', sufixo: '' },
    { nome: 'POST organizacoes encerrar', metodo: 'post', titular: 'organizacoes', sufixo: '/encerrar' },
    { nome: 'GET grupos', metodo: 'get', titular: 'grupos', sufixo: '' },
    { nome: 'POST grupos', metodo: 'post', titular: 'grupos', sufixo: '' },
    { nome: 'POST grupos encerrar', metodo: 'post', titular: 'grupos', sufixo: '/encerrar' },
  ] as const;

  it.each(ROTAS)('$nome → 403 somente_admin_plataforma, nada gravado', async (rota) => {
    const { grupoId, titularId } = await criarGrupo();
    const usuario = await criarUsuario();
    await vincular(titularId, usuario.id, { papel: 'admin_empresa' });
    const sessao = await entrar(app, usuario.email);
    const id = rota.titular === 'grupos' ? grupoId : titularId;
    const caminho = `/${rota.titular}/${id}/assinaturas${rota.sufixo}`;
    const resposta =
      rota.metodo === 'get'
        ? await request(app).get(`${PLATAFORMA}${caminho}`).set('Cookie', `sid=${sessao.sid}`)
        : await postarComo(app, sessao, { caminho, corpo: { planoId } });
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('somente_admin_plataforma');
    const historico = await historicoDe(app, admin, `/${rota.titular}/${id}/assinaturas`);
    expect(historico.historico).toEqual([]);
  });
});

describe('Auditoria plataforma.assinatura.* (RN-18)', () => {
  it('alterada guarda antes e depois das condições, sem documento', async () => {
    const caminho = await novaEmpresa();
    const criada = assinaturaDe(await postar(caminho, { planoId, observacoes: 'nota-interna-xyz' }));
    const corpo = { planoId, mensalidade: '150.00', diaVencimento: 5, modulosExtra: ['grupos'] };
    assinaturaDe(await postar(caminho, corpo));
    const [alterada] = await auditoriasDaAssinatura('plataforma.assinatura.alterada', criada.id);
    expect(alterada?.antes).toMatchObject({ mensalidade: '99.90', diaVencimento: 10, modulosExtra: [] });
    expect(alterada?.antes).toMatchObject({ temObservacoes: true, versao: 1 });
    expect(alterada?.depois).toMatchObject({ mensalidade: '150.00', diaVencimento: 5, versao: 2 });
    expect(alterada?.depois).toMatchObject({ modulosExtra: ['grupos'], temObservacoes: false });
    // A empresa titular lê este log: o texto das observações nunca é gravado (só o indicador).
    expect(alterada?.antes).not.toHaveProperty('observacoes');
    expect(alterada?.depois).not.toHaveProperty('observacoes');
    expect(JSON.stringify(alterada)).not.toContain('nota-interna-xyz');
  });

  it('criada do grupo vai sem empresa e com o grupoId em depois', async () => {
    const { grupoId } = await criarGrupo();
    const doGrupo = assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId }));
    expect(await auditoriasDaAssinatura('plataforma.assinatura.criada', doGrupo.id)).toEqual([
      expect.objectContaining({
        organizacaoId: null,
        entidadeTipo: 'assinatura',
      }),
    ]);
    const [criada] = await auditoriasDaAssinatura('plataforma.assinatura.criada', doGrupo.id);
    expect(criada?.depois).toMatchObject({ grupoId, planoId, vigenteAte: null });
  });

  it('recusa (422/409) não deixa auditoria', async () => {
    const caminho = await novaEmpresa();
    const antes = (await auditoriasDo(adminId, 'plataforma.assinatura.criada')).length;
    await postar(caminho, { planoId, modulosExtra: ['dre'] });
    await postar(caminho, { planoId, vigenteDe: hoje().somarDias(-1).paraTexto() });
    expect(await auditoriasDo(adminId, 'plataforma.assinatura.criada')).toHaveLength(antes);
  });
});
