// S2.6 · assinaturas da plataforma (D39) no Postgres real: caminho feliz de cada rota (criar,
// trocar condições no mesmo dia, nova vigência, encerrar, grupo com P-16, incluir empresa com
// P-16), 403 sem admin e sem permissão, e o DTO da empresa sem `observacoes`. O qa-engineer amplia.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  assinar,
  auditoriasDo,
  criarEmpresa,
  criarGrupo,
  criarPlano,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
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
  AssinaturaDaOrganizacaoSchema,
  AssinaturaDaPlataformaSchema,
  AssinaturasDoTitularSchema,
} from '../openapi/assinaturas.respostas.js';

const PLATAFORMA = '/api/v1/plataforma';
const Assinatura = z.object({ dados: AssinaturaDaPlataformaSchema.strict() }).strict();
const Historico = z.object({ dados: AssinaturasDoTitularSchema.strict() }).strict();
const DaEmpresa = z.object({ dados: AssinaturaDaOrganizacaoSchema.strict() }).strict();

let app: Express;
let admin: SessaoWeb;
let adminId: string;
let planoId: string;

const hoje = (): DataDeNegocio => DataDeNegocio.hoje(new Date(), 'America/Sao_Paulo');

function postar(caminho: string, corpo: object): request.Test {
  return request(app)
    .post(`${PLATAFORMA}${caminho}`)
    .set('Cookie', `sid=${admin.sid}`)
    .set('X-CSRF-Token', admin.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`)
    .send(corpo);
}

function assinaturaDe(resposta: Response): z.infer<typeof AssinaturaDaPlataformaSchema> {
  expect(resposta.status).toBe(200);
  return Assinatura.parse(resposta.body).dados;
}

async function historicoDe(caminho: string): Promise<z.infer<typeof AssinaturasDoTitularSchema>> {
  const resposta = await request(app).get(`${PLATAFORMA}${caminho}`).set('Cookie', `sid=${admin.sid}`);
  expect(resposta.status).toBe(200);
  return Historico.parse(resposta.body).dados;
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

describe('POST/GET /plataforma/organizacoes/:id/assinaturas (S2.6, D39)', () => {
  it('RN-18: cria, troca as condições no mesmo dia e abre nova vigência fechando a anterior', async () => {
    const empresa = await criarEmpresa();
    const caminho = `/organizacoes/${empresa}/assinaturas`;
    const criada = assinaturaDe(await postar(caminho, { planoId, observacoes: 'cliente piloto' }));
    expect(criada).toMatchObject({
      titular: 'empresa',
      organizacaoId: empresa,
      grupoId: null,
      plano: { id: planoId },
      diaVencimento: 10,
      modulosExtra: [],
      vigenteDe: hoje().paraTexto(),
      vigenteAte: null,
      observacoes: 'cliente piloto',
      versao: 1,
    });
    expect(await auditoriasDaAssinatura('plataforma.assinatura.criada', criada.id)).toEqual([
      expect.objectContaining({ organizacaoId: empresa, entidadeTipo: 'assinatura' }),
    ]);

    const alterada = assinaturaDe(
      await postar(caminho, { planoId, mensalidade: '150.00', diaVencimento: 5 }),
    );
    expect(alterada).toMatchObject({ id: criada.id, mensalidade: '150.00', diaVencimento: 5, versao: 2 });
    expect(await auditoriasDaAssinatura('plataforma.assinatura.alterada', criada.id)).toHaveLength(1);

    const proxima = hoje().fimDoMes().somarDias(1).paraTexto();
    const nova = assinaturaDe(await postar(caminho, { planoId, vigenteDe: proxima }));
    expect(nova.vigenteDe).toBe(proxima);
    const historico = await historicoDe(caminho);
    expect(historico.vigente?.id).toBe(criada.id);
    expect(historico.historico.map((a) => [a.id, a.vigenteAte])).toEqual([
      [nova.id, null],
      [criada.id, hoje().fimDoMes().paraTexto()],
    ]);
    const [auditoria] = await auditoriasDaAssinatura('plataforma.assinatura.criada', nova.id);
    expect(auditoria?.depois).toMatchObject({
      anterior: { id: criada.id, vigenteAte: hoje().fimDoMes().paraTexto() },
    });
  });

  it('vigenteDe no passado → 422 vigencia_no_passado; plano inexistente → 404', async () => {
    const empresa = await criarEmpresa();
    const caminho = `/organizacoes/${empresa}/assinaturas`;
    const passado = await postar(caminho, { planoId, vigenteDe: hoje().somarDias(-1).paraTexto() });
    expect(passado.status).toBe(422);
    expect(erroDe(passado).codigo).toBe('vigencia_no_passado');
    expect((await postar(caminho, { planoId: novoUuidV7() })).status).toBe(404);
  });

  it('encerrar: fecha em hoje e audita plataforma.assinatura.encerrada', async () => {
    const empresa = await criarEmpresa();
    const caminho = `/organizacoes/${empresa}/assinaturas`;
    const criada = assinaturaDe(await postar(caminho, { planoId }));
    const encerrada = assinaturaDe(await postar(`${caminho}/encerrar`, {}));
    expect(encerrada).toMatchObject({ id: criada.id, vigenteAte: hoje().paraTexto() });
    expect(await auditoriasDaAssinatura('plataforma.assinatura.encerrada', criada.id)).toEqual([
      expect.objectContaining({
        antes: { vigenteAte: null },
        depois: { vigenteAte: hoje().paraTexto(), motivo: 'manual' },
      }),
    ]);
  });

  it('403 para quem não é admin da plataforma', async () => {
    const empresa = await criarEmpresa();
    const usuario = await criarUsuario();
    await vincular(empresa, usuario.id, { papel: 'admin_empresa' });
    const sessao = await entrar(app, usuario.email);
    const resposta = await request(app)
      .get(`${PLATAFORMA}/organizacoes/${empresa}/assinaturas`)
      .set('Cookie', `sid=${sessao.sid}`);
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('somente_admin_plataforma');
  });
});

describe('P-16: assinatura do grupo e entrada no grupo (S2.6, D39 3)', () => {
  it('POST do grupo encerra a própria do membro no fim do mês; GET /organizacao/assinatura mostra a do grupo', async () => {
    const { grupoId, titularId } = await criarGrupo();
    const propria = await assinar({ organizacaoId: titularId }, { modulos: ['dre'] });
    const doGrupo = assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId }));
    expect(doGrupo).toMatchObject({ titular: 'grupo', grupoId, organizacaoId: null });

    const historico = await historicoDe(`/organizacoes/${titularId}/assinaturas`);
    expect(historico.historico.find((a) => a.id === propria)?.vigenteAte).toBe(hoje().fimDoMes().paraTexto());
    expect(await auditoriasDaAssinatura('plataforma.assinatura.encerrada', propria)).toEqual([
      expect.objectContaining({
        organizacaoId: titularId,
        depois: { vigenteAte: hoje().fimDoMes().paraTexto(), motivo: 'entrada_no_grupo', grupoId },
      }),
    ]);

    const usuario = await criarUsuario();
    await vincular(titularId, usuario.id, { papel: 'admin_empresa' });
    const sessao = await entrar(app, usuario.email);
    const lida = await request(app).get('/api/v1/organizacao/assinatura').set('Cookie', `sid=${sessao.sid}`);
    expect(lida.status).toBe(200);
    const { assinatura } = DaEmpresa.parse(lida.body).dados;
    expect(assinatura).toMatchObject({ titular: 'grupo', plano: { id: planoId }, vigenteAte: null });
    expect(assinatura).not.toHaveProperty('mensalidade');
    expect(assinatura).not.toHaveProperty('observacoes');
  });

  it('incluir empresa num grupo com assinatura encerra a própria dela', async () => {
    const { grupoId } = await criarGrupo();
    assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId }));
    const empresa = await criarEmpresa();
    const propria = await assinar({ organizacaoId: empresa }, { modulos: ['dre'] });
    const incluida = await postar(`/grupos/${grupoId}/empresas`, { organizacaoId: empresa });
    expect(incluida.status).toBe(200);
    const historico = await historicoDe(`/organizacoes/${empresa}/assinaturas`);
    expect(historico.historico.find((a) => a.id === propria)?.vigenteAte).toBe(hoje().fimDoMes().paraTexto());
  });
  it('POST do grupo com membro agendado depois do fim → 409 assinatura_propria_agendada e nada é gravado', async () => {
    const { grupoId, titularId } = await criarGrupo();
    const depois = hoje().fimDoMes().somarDias(1).fimDoMes().somarDias(1).paraTexto();
    await assinar({ organizacaoId: titularId }, { modulos: ['dre'], de: depois });
    const resposta = await postar(`/grupos/${grupoId}/assinaturas`, { planoId });
    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('assinatura_propria_agendada');
    expect((await historicoDe(`/grupos/${grupoId}/assinaturas`)).historico).toEqual([]);
  });

  it('T2: própria de empresa coberta pelo grupo → 409 empresa_coberta_pelo_grupo', async () => {
    const { grupoId, titularId } = await criarGrupo();
    assinaturaDe(await postar(`/grupos/${grupoId}/assinaturas`, { planoId }));
    const resposta = await postar(`/organizacoes/${titularId}/assinaturas`, { planoId });
    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('empresa_coberta_pelo_grupo');
  });
});

describe('GET /organizacao/assinatura (S2.6, D39 4)', () => {
  it('RN-23: a própria, com mensalidade e vencimento, sem observacoes', async () => {
    const empresa = await criarEmpresa();
    assinaturaDe(await postar(`/organizacoes/${empresa}/assinaturas`, { planoId, observacoes: 'interna' }));
    const usuario = await criarUsuario();
    await vincular(empresa, usuario.id, { papel: 'admin_empresa' });
    const sessao = await entrar(app, usuario.email);
    const resposta = await request(app)
      .get('/api/v1/organizacao/assinatura')
      .set('Cookie', `sid=${sessao.sid}`);
    expect(resposta.status).toBe(200);
    const { assinatura } = DaEmpresa.parse(resposta.body).dados;
    expect(assinatura).toMatchObject({
      titular: 'empresa',
      diaVencimento: 10,
      vigenteDe: hoje().paraTexto(),
    });
    expect(assinatura?.modulos).toContain('dre');
    expect(JSON.stringify(resposta.body)).not.toContain('interna');
  });

  it('sem assinatura → null; sem organizacao.gerenciar → 403 sem_permissao', async () => {
    const empresa = await criarEmpresa();
    const admin2 = await criarUsuario();
    await vincular(empresa, admin2.id, { papel: 'admin_empresa' });
    const comPermissao = await entrar(app, admin2.email);
    const vazia = await request(app)
      .get('/api/v1/organizacao/assinatura')
      .set('Cookie', `sid=${comPermissao.sid}`);
    expect(DaEmpresa.parse(vazia.body).dados).toEqual({ assinatura: null });

    const leitor = await criarUsuario();
    await vincular(empresa, leitor.id, { papel: 'financeiro' });
    const sessao = await entrar(app, leitor.email);
    const negada = await request(app)
      .get('/api/v1/organizacao/assinatura')
      .set('Cookie', `sid=${sessao.sid}`);
    expect(negada.status).toBe(403);
    expect(erroDe(negada).codigo).toBe('sem_permissao');
  });
});
