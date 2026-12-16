// S2.6 · assinaturas da plataforma (D39) no Postgres real: corridas (dois POSTs no mesmo titular;
// POST da assinatura × PATCH do plano), P-16 pela API (retirada não reabre; grupo agendado) e o
// isolamento do GET /organizacao/assinatura (API e RLS).
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  assinar,
  auditoriasDo,
  banco,
  criarEmpresa,
  criarGrupo,
  criarPlano,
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
import {
  assinaturaDe,
  daEmpresa,
  hoje,
  historicoDe,
  inicioDoProximoMes,
  modulosDoPlano,
  PLATAFORMA,
  postar as postarComo,
  semSobreposicao,
} from './cenario-de-assinaturas.js';

let app: Express;
let admin: SessaoWeb;
let adminId: string;
let planoId: string;

function postar(caminho: string, corpo: object): request.Test {
  return postarComo(app, admin, { caminho, corpo });
}

async function sessaoDaEmpresa(organizacaoId: string): Promise<SessaoWeb> {
  const usuario = await criarUsuario();
  await vincular(organizacaoId, usuario.id, { papel: 'admin_empresa' });
  return entrar(app, usuario.email);
}

function editarPlano(id: string, corpo: object): request.Test {
  return request(app)
    .patch(`${PLATAFORMA}/planos/${id}`)
    .set('Cookie', `sid=${admin.sid}`)
    .set('X-CSRF-Token', admin.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`)
    .send(corpo);
}

function statusDe(respostas: readonly Response[]): number[] {
  return respostas.map((resposta) => resposta.status).sort();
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

describe('Corridas no mesmo titular (S2.6, D39)', () => {
  it('dois POSTs no mesmo dia, ao mesmo tempo: uma versão só (criada e depois alterada)', async () => {
    const caminho = `/organizacoes/${await criarEmpresa()}/assinaturas`;
    const respostas = await Promise.all([
      postar(caminho, { planoId, mensalidade: '10.00' }),
      postar(caminho, { planoId, mensalidade: '20.00' }),
    ]);
    expect(statusDe(respostas)).toEqual([200, 200]);
    const { historico } = await historicoDe(app, admin, caminho);
    expect(historico).toHaveLength(1);
    const [unica] = historico;
    expect(unica?.versao).toBe(2);
    const ultima = respostas.map((r) => assinaturaDe(r)).find((a) => a.versao === 2);
    expect(unica?.mensalidade).toBe(ultima?.mensalidade);
    expect(await auditoriasDo(adminId, 'plataforma.assinatura.criada')).toEqual(
      expect.arrayContaining([expect.objectContaining({ entidadeId: unica?.id })]),
    );
  });

  it('POSTs simultâneos com inícios diferentes: só 200 ou 409 vigencia_retroativa, sem sobreposição', async () => {
    const caminho = `/organizacoes/${await criarEmpresa()}/assinaturas`;
    const inicios = [30, 10, 40, 20].map((dias) => hoje().somarDias(dias).paraTexto());
    const respostas = await Promise.all(
      inicios.map(async (vigenteDe) => postar(caminho, { planoId, vigenteDe })),
    );
    const recusadas = respostas.filter((resposta) => resposta.status !== 200);
    for (const recusada of recusadas) {
      expect(recusada.status).toBe(409);
      expect(erroDe(recusada).codigo).toBe('vigencia_retroativa');
    }
    const { historico } = await historicoDe(app, admin, caminho);
    expect(historico).toHaveLength(respostas.length - recusadas.length);
    expect(historico[0]?.vigenteAte).toBeNull();
    semSobreposicao(historico);
  });

  it('POST da assinatura × PATCH do plano tirando módulo: os dois terminam e o estado é coerente', async () => {
    for (let rodada = 0; rodada < 3; rodada += 1) {
      const plano = await criarPlano(['dre', 'fluxo_de_caixa']);
      const caminho = `/organizacoes/${await criarEmpresa()}/assinaturas`;
      const [post, patch] = await Promise.all([
        postar(caminho, { planoId: plano }),
        editarPlano(plano, { versao: 1, modulos: ['dre'] }),
      ]);
      expect(post.status).toBe(200);
      const modulos = await modulosDoPlano(plano);
      if (patch.status === 200) {
        expect(modulos).toEqual(['dre']);
        continue;
      }
      // A assinatura venceu a corrida: sem confirmarImpacto, o plano não perde o módulo.
      expect(patch.status).toBe(409);
      expect(erroDe(patch).codigo).toBe('plano_com_assinaturas');
      expect(modulos).toEqual(['dre', 'fluxo_de_caixa']);
    }
  });

  it('POST da assinatura com o extra × PATCH tirando-o do plano: nunca módulo repetido nem perdido', async () => {
    const plano = await criarPlano(['dre', 'fluxo_de_caixa']);
    const caminho = `/organizacoes/${await criarEmpresa()}/assinaturas`;
    const [post, patch] = await Promise.all([
      postar(caminho, { planoId: plano, modulosExtra: ['fluxo_de_caixa'] }),
      editarPlano(plano, { versao: 1, modulos: ['dre'], confirmarImpacto: true }),
    ]);
    expect(patch.status).toBe(200);
    expect(await modulosDoPlano(plano)).toEqual(['dre']);
    if (post.status === 200) {
      expect(assinaturaDe(post).modulosExtra).toEqual(['fluxo_de_caixa']);
      return;
    }
    expect(post.status).toBe(422);
    expect(erroDe(post).codigo).toBe('modulo_ja_no_plano');
    expect((await historicoDe(app, admin, caminho)).historico).toEqual([]);
  });
});

describe('P-16 pela API (S2.6, D39 3)', () => {
  it('retirar a empresa do grupo não reabre a assinatura própria dela', async () => {
    const { grupoId } = await criarGrupo();
    assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId }));
    const empresa = await criarEmpresa();
    const propria = await assinar({ organizacaoId: empresa }, { modulos: ['dre'] });
    expect((await postar(`/grupos/${grupoId}/empresas`, { organizacaoId: empresa })).status).toBe(200);

    const retirada = await request(app)
      .delete(`${PLATAFORMA}/grupos/${grupoId}/empresas/${empresa}`)
      .set('Cookie', `sid=${admin.sid}`)
      .set('X-CSRF-Token', admin.csrf)
      .set('Idempotency-Key', `chave-${novoUuidV7()}`);
    expect(retirada.status).toBe(200);

    const fimDoMes = hoje().fimDoMes().paraTexto();
    const { historico } = await historicoDe(app, admin, `/organizacoes/${empresa}/assinaturas`);
    expect(historico).toEqual([expect.objectContaining({ id: propria, vigenteAte: fimDoMes })]);
    const encerramentos = await auditoriasDo(adminId, 'plataforma.assinatura.encerrada');
    expect(encerramentos.filter((linha) => linha.entidadeId === propria)).toEqual([
      expect.objectContaining({
        organizacaoId: empresa,
        antes: { vigenteAte: null },
        depois: { vigenteAte: fimDoMes, motivo: 'entrada_no_grupo', grupoId },
      }),
    ]);
  });

  it('grupo agendado depois do fim do mês: a própria do membro fecha na véspera do início do grupo', async () => {
    const { grupoId, titularId } = await criarGrupo();
    const propria = await assinar({ organizacaoId: titularId }, { modulos: ['fluxo_de_caixa'] });
    const inicio = inicioDoProximoMes().fimDoMes().somarDias(10);
    const vespera = inicio.somarDias(-1).paraTexto();
    assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId, vigenteDe: inicio.paraTexto() }));

    const { historico } = await historicoDe(app, admin, `/organizacoes/${titularId}/assinaturas`);
    expect(historico).toEqual([expect.objectContaining({ id: propria, vigenteAte: vespera })]);
    const { assinatura } = await daEmpresa(app, await sessaoDaEmpresa(titularId));
    expect(assinatura).toMatchObject({ titular: 'empresa', vigenteAte: vespera, mensalidade: '99.90' });
    expect(assinatura?.modulos).toContain('fluxo_de_caixa');
  });

  it('incluir no grupo empresa com própria agendada depois do fim → 409 e nada muda', async () => {
    const { grupoId } = await criarGrupo();
    assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId }));
    const empresa = await criarEmpresa();
    const depois = inicioDoProximoMes().fimDoMes().somarDias(1).paraTexto();
    const agendada = await assinar({ organizacaoId: empresa }, { modulos: ['dre'], de: depois });
    const resposta = await postar(`/grupos/${grupoId}/empresas`, { organizacaoId: empresa });
    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'assinatura_propria_agendada',
      detalhes: { assinaturaId: agendada, vigenteDe: depois },
    });
    const grupoDaEmpresa = await banco.comSistema(async (tx) =>
      tx.organizacao.findUniqueOrThrow({ where: { id: empresa }, select: { grupoId: true } }),
    );
    expect(grupoDaEmpresa.grupoId).toBeNull();
  });

  it('nova versão do grupo no mesmo dia não fecha de novo a própria já fechada', async () => {
    const { grupoId, titularId } = await criarGrupo();
    const propria = await assinar({ organizacaoId: titularId }, { modulos: ['dre'] });
    assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId }));
    const alterada = assinaturaDe(
      await postar(`/grupos/${grupoId}/assinaturas`, { planoId, mensalidade: '1.00' }),
    );
    expect(alterada.versao).toBe(2);
    const encerramentos = await auditoriasDo(adminId, 'plataforma.assinatura.encerrada');
    expect(encerramentos.filter((linha) => linha.entidadeId === propria)).toHaveLength(1);
  });
});

describe('Isolamento do GET /organizacao/assinatura (S2.6, D39 4)', () => {
  it('cada empresa vê só a própria; a sem assinatura vê null', async () => {
    const [a, b, c] = await Promise.all([criarEmpresa(), criarEmpresa(), criarEmpresa()]);
    const planoB = await criarPlano(['fluxo_de_caixa']);
    assinaturaDe(await postar(`/organizacoes/${a}/assinaturas`, { planoId, mensalidade: '111.00' }));
    const corpoB = { planoId: planoB, mensalidade: '222.00', diaVencimento: 20, observacoes: 'segredo-B' };
    assinaturaDe(await postar(`/organizacoes/${b}/assinaturas`, corpoB));

    const vistaA = await daEmpresa(app, await sessaoDaEmpresa(a));
    expect(vistaA.assinatura).toMatchObject({
      plano: { id: planoId },
      mensalidade: '111.00',
      diaVencimento: 10,
    });
    const vistaB = await daEmpresa(app, await sessaoDaEmpresa(b));
    expect(vistaB.assinatura).toMatchObject({
      plano: { id: planoB },
      mensalidade: '222.00',
      diaVencimento: 20,
    });
    expect(JSON.stringify(vistaB)).not.toContain('segredo-B');
    expect(await daEmpresa(app, await sessaoDaEmpresa(c))).toEqual({ assinatura: null });
  });

  it('usuário das duas empresas: trocar a empresa ativa troca a assinatura vista', async () => {
    const [a, b] = await Promise.all([criarEmpresa(), criarEmpresa()]);
    assinaturaDe(await postar(`/organizacoes/${a}/assinaturas`, { planoId, mensalidade: '111.00' }));
    const usuario = await criarUsuario();
    await vincular(a, usuario.id, { papel: 'admin_empresa' });
    await vincular(b, usuario.id, { papel: 'admin_empresa' });
    const sessao = await entrar(app, usuario.email);
    expect((await trocar(app, sessao, a)).status).toBe(200);
    expect((await daEmpresa(app, sessao)).assinatura?.mensalidade).toBe('111.00');
    expect((await trocar(app, sessao, b)).status).toBe(200);
    expect(await daEmpresa(app, sessao)).toEqual({ assinatura: null });
  });

  it('RLS: no comTenant a empresa lê só a própria e a do grupo dela, nunca a de outra', async () => {
    const { grupoId, titularId } = await criarGrupo();
    const doGrupo = assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId }));
    const outra = await criarEmpresa();
    const daOutra = assinaturaDe(await postar(`/organizacoes/${outra}/assinaturas`, { planoId }));
    const usuario = await criarUsuario();
    await vincular(titularId, usuario.id, { papel: 'admin_empresa' });
    const ator = { organizacaoId: titularId, usuarioId: usuario.id };
    const ids = await banco.comTenant(
      ator,
      async (tx) => tx.$queryRaw<{ id: string }[]>`select id from assinaturas_plataforma`,
    );
    expect(ids.map((linha) => linha.id)).toEqual([doGrupo.id]);
    expect(ids.map((linha) => linha.id)).not.toContain(daOutra.id);
  });
});
