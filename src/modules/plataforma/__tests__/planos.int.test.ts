// S2.3 · /plataforma/planos no Postgres real (docs/04 P08, D35): caminho feliz do admin da
// plataforma, 403 de quem não é admin, validação (400), idempotência, CSRF, trava otimista com
// corrida, retirada de módulo com assinatura vigente e o efeito nos módulos de uma empresa
// assinante (RN-23: os módulos vêm do plano da assinatura que cobre a empresa).
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MODULOS, MODULOS_SEMPRE_ATIVOS, type Modulo } from '../../../domain/permissoes/modulos.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  assinar,
  auditoriasDo,
  banco,
  criarEmpresa,
  criarUsuario,
  encerrarAssinatura,
  encerrarTudo,
  entrar,
  erroDe,
  lerMe,
  MeResposta,
  novaApp,
  type SessaoWeb,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { PlanoSchema } from '../openapi/plataforma-planos.respostas.js';
import { criarAdmin, encerrarDono, entrarComoAdmin, planoDaAssinatura } from './cenario-de-plataforma.js';

const ROTA = '/api/v1/plataforma/planos';
const PlanoResposta = z.object({ dados: PlanoSchema.strict() }).strict();
const ListaResposta = z.object({ dados: z.array(PlanoSchema.strict()) }).strict();
type Plano = z.infer<typeof PlanoSchema>;

let app: Express;
let admin: SessaoWeb;
let adminId: string;

interface OpcoesDeEscrita {
  readonly sessao?: SessaoWeb;
  /** Padrão: uma chave nova. */
  readonly chave?: string;
  /** Padrão: true (manda o X-CSRF-Token certo). */
  readonly csrf?: boolean;
}

function escrever(metodo: 'post' | 'patch', caminho: string, opcoes: OpcoesDeEscrita = {}): request.Test {
  const sessao = opcoes.sessao ?? admin;
  const cliente = request(app);
  const pedido = metodo === 'post' ? cliente.post(caminho) : cliente.patch(caminho);
  const comCookie = pedido
    .set('Cookie', `sid=${sessao.sid}`)
    .set('Idempotency-Key', opcoes.chave ?? `chave-${novoUuidV7()}`);
  return opcoes.csrf === false ? comCookie : comCookie.set('X-CSRF-Token', sessao.csrf);
}

async function criarPlanoPelaApi(
  corpo: Record<string, unknown>,
  opcoes?: OpcoesDeEscrita,
): Promise<Response> {
  return escrever('post', ROTA, opcoes).send(corpo);
}

async function editar(
  id: string,
  corpo: Record<string, unknown>,
  opcoes?: OpcoesDeEscrita,
): Promise<Response> {
  return escrever('patch', `${ROTA}/${id}`, opcoes).send(corpo);
}

async function ler(id: string): Promise<Response> {
  return request(app).get(`${ROTA}/${id}`).set('Cookie', `sid=${admin.sid}`);
}

async function listar(consulta: string): Promise<Response> {
  return request(app).get(`${ROTA}${consulta}`).set('Cookie', `sid=${admin.sid}`);
}

const codigoNovo = (): string => `t_${novoUuidV7().replace(/-/g, '').slice(-20)}`;

/** Plano novo pela API (201), com o corpo mínimo e o que vier em `extra`. */
async function planoNovo(extra: Record<string, unknown> = {}): Promise<Plano> {
  const resposta = await criarPlanoPelaApi({
    codigo: codigoNovo(),
    nome: 'P',
    mensalidade: '10.00',
    ...extra,
  });
  expect(resposta.status).toBe(201);
  return PlanoResposta.parse(resposta.body).dados;
}

async function auditoriasDoPlano(acao: string, planoId: string): Promise<unknown[]> {
  return (await auditoriasDo(adminId, acao)).filter((a) => a.entidadeId === planoId);
}

/** Planos com o código (pelo banco, sem passar pela API). */
async function planosComCodigo(codigo: string): Promise<number> {
  return banco.comSistema(async (tx) => tx.plano.count({ where: { codigo } }));
}

beforeAll(async () => {
  app = novaApp();
  const usuario = await criarAdmin();
  adminId = usuario.id;
  admin = await entrarComoAdmin(app, usuario.email);
});

afterAll(async () => {
  await encerrarDono();
  await encerrarTudo();
});

describe('/plataforma/planos (S2.3)', () => {
  it('cria, lê, lista e edita um plano; auditoria criado e alterado', async () => {
    const codigo = codigoNovo();
    const criado = await criarPlanoPelaApi({
      codigo,
      nome: 'Teste',
      mensalidade: '199.90',
      modulos: ['dre', 'bancario'],
    });
    expect(criado.status).toBe(201);
    const plano = PlanoResposta.parse(criado.body).dados;
    expect(plano).toMatchObject({
      codigo,
      mensalidade: '199.90',
      ativo: true,
      modulos: ['bancario', 'dre'],
      versao: 1,
    });

    const lido = await ler(plano.id);
    expect(PlanoResposta.parse(lido.body).dados).toEqual(plano);
    const lista = await listar('?ativo=true');
    expect(ListaResposta.parse(lista.body).dados.map((p) => p.id)).toContain(plano.id);

    const editado = await editar(plano.id, { versao: 1, mensalidade: '249.00', modulos: ['dre', 'fiscal'] });
    expect(editado.status).toBe(200);
    expect(PlanoResposta.parse(editado.body).dados).toMatchObject({
      mensalidade: '249.00',
      modulos: ['dre', 'fiscal'],
      versao: 2,
    });

    const [auditoria] = (await auditoriasDo(adminId, 'plataforma.plano.alterado')).filter(
      (a) => a.entidadeId === plano.id,
    );
    expect(auditoria).toMatchObject({ organizacaoId: null, entidadeTipo: 'plano' });
    expect(auditoria?.antes).toMatchObject({
      mensalidade: '199.90',
      modulos: ['bancario', 'dre'],
      versao: 1,
    });
    expect(auditoria?.depois).toMatchObject({ mensalidade: '249.00', modulos: ['dre', 'fiscal'], versao: 2 });
    expect((await auditoriasDo(adminId, 'plataforma.plano.criado')).map((a) => a.entidadeId)).toContain(
      plano.id,
    );
  });

  it('código repetido: 409 plano_codigo_existente', async () => {
    const corpo = { codigo: codigoNovo(), nome: 'Repetido', mensalidade: '0.00' };
    expect((await criarPlanoPelaApi(corpo)).status).toBe(201);
    const repetido = await criarPlanoPelaApi(corpo);
    expect(repetido.status).toBe(409);
    expect(erroDe(repetido).codigo).toBe('plano_codigo_existente');
  });

  it('versão desatualizada: 409 estado_alterado com a versão atual; sem mudança: 200 sem gravar', async () => {
    const plano = PlanoResposta.parse(
      (await criarPlanoPelaApi({ codigo: codigoNovo(), nome: 'V', mensalidade: '1.00' })).body,
    ).dados;
    const igual = await editar(plano.id, { versao: 1, nome: 'V' });
    expect(PlanoResposta.parse(igual.body).dados.versao).toBe(1);
    expect(await auditoriasDoPlano('plataforma.plano.alterado', plano.id)).toEqual([]);
    const velho = await editar(plano.id, { versao: 2, nome: 'W' });
    expect(velho.status).toBe(409);
    expect(erroDe(velho)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: 1 } });
  });

  it('retirar módulo com assinatura vigente exige confirmarImpacto; com ela, audita a retirada', async () => {
    const empresa = await criarEmpresa();
    await assinar({ organizacaoId: empresa }, { modulos: ['dre'] });
    const plano = PlanoResposta.parse(
      (
        await criarPlanoPelaApi({
          codigo: codigoNovo(),
          nome: 'Com assinatura',
          mensalidade: '10.00',
          modulos: ['dre', 'fiscal'],
        })
      ).body,
    ).dados;
    await banco.comSistema(
      async (tx) =>
        tx.$executeRaw`update assinaturas_plataforma set plano_id = ${plano.id}::uuid where organizacao_id = ${empresa}::uuid`,
    );
    const semConfirmar = await editar(plano.id, { versao: 1, modulos: ['fiscal'] });
    expect(semConfirmar.status).toBe(409);
    expect(erroDe(semConfirmar)).toMatchObject({
      codigo: 'plano_com_assinaturas',
      detalhes: { assinaturasVigentes: 1 },
    });

    const confirmado = await editar(plano.id, { versao: 1, modulos: ['fiscal'], confirmarImpacto: true });
    expect(PlanoResposta.parse(confirmado.body).dados.modulos).toEqual(['fiscal']);
    const [retirada] = (await auditoriasDo(adminId, 'plataforma.plano.modulo_retirado')).filter(
      (a) => a.entidadeId === plano.id,
    );
    expect(retirada?.depois).toMatchObject({ retirados: ['dre'], assinaturasVigentes: 1 });
  });

  it('assinatura encerrada não conta: retirar módulo sem confirmarImpacto dá 200', async () => {
    const empresa = await criarEmpresa();
    const assinatura = await assinar({ organizacaoId: empresa }, { modulos: ['dre', 'fiscal'] });
    const planoId = await planoDaAssinatura(assinatura);
    await encerrarAssinatura(assinatura);

    const resposta = await editar(planoId, { versao: 1, modulos: ['fiscal'] });

    expect(resposta.status).toBe(200);
    expect(PlanoResposta.parse(resposta.body).dados).toMatchObject({ modulos: ['fiscal'], versao: 2 });
    const [retirada] = await auditoriasDoPlano('plataforma.plano.modulo_retirado', planoId);
    expect(retirada).toMatchObject({ depois: { retirados: ['dre'], assinaturasVigentes: 0, versao: 2 } });
  });

  it('quem não é admin da plataforma recebe 403 somente_admin_plataforma', async () => {
    const empresa = await criarEmpresa();
    const usuario = await criarUsuario();
    await vincular(empresa, usuario.id, { papel: 'admin_empresa' });
    const comum = await entrar(app, usuario.email);
    const resposta = await request(app).get(ROTA).set('Cookie', `sid=${comum.sid}`);
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('somente_admin_plataforma');

    const codigo = codigoNovo();
    const escrita = await criarPlanoPelaApi({ codigo, nome: 'X', mensalidade: '1.00' }, { sessao: comum });
    expect(erroDe(escrita).codigo).toBe('somente_admin_plataforma');
    expect(await planosComCodigo(codigo)).toBe(0);
  });

  it('id que não existe: GET e PATCH → 404 nao_encontrado', async () => {
    const id = novoUuidV7();
    const lido = await ler(id);
    expect(lido.status).toBe(404);
    expect(erroDe(lido).codigo).toBe('nao_encontrado');
    const editado = await editar(id, { versao: 1, nome: 'X' });
    expect(editado.status).toBe(404);
    expect(erroDe(editado).codigo).toBe('nao_encontrado');
  });
});

describe('/plataforma/planos · Idempotency-Key no POST (S2.3)', () => {
  it('mesma chave e mesmo corpo → replay com a mesma resposta; um plano e uma auditoria só', async () => {
    const chave = `chave-${novoUuidV7()}`;
    const corpo = { codigo: codigoNovo(), nome: 'Replay', mensalidade: '59.90', modulos: ['dre'] };

    const primeira = await criarPlanoPelaApi(corpo, { chave });
    const segunda = await criarPlanoPelaApi(corpo, { chave });

    expect(primeira.status).toBe(201);
    expect(segunda.status).toBe(201);
    expect(segunda.headers['idempotent-replayed']).toBe('true');
    expect(segunda.body).toEqual(primeira.body);
    const plano = PlanoResposta.parse(primeira.body).dados;
    expect(await planosComCodigo(corpo.codigo)).toBe(1);
    expect(await auditoriasDoPlano('plataforma.plano.criado', plano.id)).toHaveLength(1);
  });

  it('mesma chave com outro corpo → 409 idempotencia_conflito, sem criar o segundo plano', async () => {
    const chave = `chave-${novoUuidV7()}`;
    const corpo = { codigo: codigoNovo(), nome: 'Original', mensalidade: '10.00' };
    expect((await criarPlanoPelaApi(corpo, { chave })).status).toBe(201);

    const outroCodigo = codigoNovo();
    const conflito = await criarPlanoPelaApi({ ...corpo, codigo: outroCodigo }, { chave });

    expect(conflito.status).toBe(409);
    expect(erroDe(conflito).codigo).toBe('idempotencia_conflito');
    expect(await planosComCodigo(outroCodigo)).toBe(0);
  });

  it('a chave é do usuário: outro admin com a mesma chave e o mesmo corpo não recebe o replay', async () => {
    const outro = await criarAdmin();
    const sessaoDoOutro = await entrarComoAdmin(app, outro.email);
    const chave = `chave-${novoUuidV7()}`;
    const corpo = { codigo: codigoNovo(), nome: 'Dois admins', mensalidade: '10.00' };
    expect((await criarPlanoPelaApi(corpo, { chave })).status).toBe(201);

    const doOutro = await criarPlanoPelaApi(corpo, { chave, sessao: sessaoDoOutro });

    expect(doOutro.headers['idempotent-replayed']).toBeUndefined();
    expect(doOutro.status).toBe(409);
    expect(erroDe(doOutro).codigo).toBe('plano_codigo_existente');
  });

  it('sem Idempotency-Key → 400 idempotency_key_obrigatoria, nada criado', async () => {
    const codigo = codigoNovo();
    const resposta = await request(app)
      .post(ROTA)
      .set('Cookie', `sid=${admin.sid}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ codigo, nome: 'Sem chave', mensalidade: '1.00' });
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('idempotency_key_obrigatoria');
    expect(await planosComCodigo(codigo)).toBe(0);
  });
});

describe('/plataforma/planos · validação 400 (S2.3)', () => {
  const corpoValido = (): Record<string, unknown> => ({
    codigo: codigoNovo(),
    nome: 'N',
    mensalidade: '1.00',
  });

  it.each<[string, Record<string, unknown>]>([
    ['campo desconhecido', { extra: true }],
    ['módulo sempre ativo (nucleo)', { modulos: ['nucleo'] }],
    ['módulo sempre ativo (contas_a_pagar)', { modulos: ['dre', 'contas_a_pagar'] }],
    ['módulo da plataforma (assinaturas)', { modulos: ['assinaturas'] }],
    ['módulo fora do catálogo', { modulos: ['inexistente'] }],
    ['mensalidade com 3 casas', { mensalidade: '10.001' }],
    ['mensalidade negativa', { mensalidade: '-1.00' }],
    ['mensalidade como número', { mensalidade: 10 }],
    ['mensalidade acima de 13 dígitos inteiros', { mensalidade: '10000000000000.00' }],
    ['código fora do formato', { codigo: 'Plano Básico' }],
    ['nome vazio', { nome: '   ' }],
    ['ativo no POST (nasce ativo)', { ativo: false }],
  ])('POST com %s → 400 validacao, nada criado', async (_caso, mudanca) => {
    const corpo = { ...corpoValido(), ...mudanca };

    const resposta = await criarPlanoPelaApi(corpo);

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    if (typeof corpo.codigo === 'string') expect(await planosComCodigo(corpo.codigo)).toBe(0);
  });

  it.each<[string, Record<string, unknown>]>([
    ['campo desconhecido', { versao: 1, nome: 'X', extra: true }],
    ['codigo (não muda depois de criado)', { versao: 1, codigo: 'outro_codigo' }],
    ['só a versao', { versao: 1 }],
    ['só versao e confirmarImpacto', { versao: 1, confirmarImpacto: true }],
    ['sem versao', { nome: 'X' }],
    ['versao zero', { versao: 0, nome: 'X' }],
    ['módulo da plataforma (assinaturas)', { versao: 1, modulos: ['assinaturas'] }],
    ['módulo sempre ativo (nucleo)', { versao: 1, modulos: ['nucleo'] }],
    ['mensalidade com 3 casas', { versao: 1, mensalidade: '0.999' }],
    ['mensalidade negativa', { versao: 1, mensalidade: '-0.01' }],
    ['ativo como texto', { versao: 1, ativo: 'false' }],
  ])('PATCH com %s → 400 validacao, plano intacto', async (_caso, corpo) => {
    const plano = await planoNovo({ modulos: ['dre'] });

    const resposta = await editar(plano.id, corpo);

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(PlanoResposta.parse((await ler(plano.id)).body).dados).toEqual(plano);
  });

  it('PATCH com id fora do formato UUID → 400 validacao', async () => {
    const resposta = await editar('nao-e-uuid', { versao: 1, nome: 'X' });
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });
});

describe('/plataforma/planos · ?ativo (S2.3)', () => {
  it('?ativo=false lista só inativos (com o desativado); ?ativo=true não o traz; sem filtro, todos', async () => {
    const plano = await planoNovo();
    const desativado = await editar(plano.id, { versao: 1, ativo: false });
    expect(PlanoResposta.parse(desativado.body).dados).toMatchObject({ ativo: false, versao: 2 });

    const inativos = ListaResposta.parse((await listar('?ativo=false')).body).dados;
    const ativos = ListaResposta.parse((await listar('?ativo=true')).body).dados;
    const todos = ListaResposta.parse((await listar('')).body).dados;

    expect(inativos.map((p) => p.id)).toContain(plano.id);
    expect(inativos.every((p) => !p.ativo)).toBe(true);
    expect(ativos.map((p) => p.id)).not.toContain(plano.id);
    expect(ativos.every((p) => p.ativo)).toBe(true);
    expect(todos.map((p) => p.id)).toContain(plano.id);
  });

  it.each(['sim', '1', 'TRUE'])('?ativo=%s → 400 validacao', async (valor) => {
    const resposta = await listar(`?ativo=${valor}`);
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });

  it('parâmetro de consulta desconhecido → 400 validacao', async () => {
    const resposta = await listar('?codigo=x');
    expect(resposta.status).toBe(400);
  });
});

describe('/plataforma/planos · CSRF (S2.3)', () => {
  it('POST sem X-CSRF-Token → 403 csrf_invalido, nada criado', async () => {
    const codigo = codigoNovo();
    const resposta = await criarPlanoPelaApi({ codigo, nome: 'C', mensalidade: '1.00' }, { csrf: false });
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('csrf_invalido');
    expect(await planosComCodigo(codigo)).toBe(0);
  });

  it('PATCH sem X-CSRF-Token → 403 csrf_invalido, plano intacto', async () => {
    const plano = await planoNovo();
    const resposta = await editar(plano.id, { versao: 1, nome: 'Outro' }, { csrf: false });
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('csrf_invalido');
    expect(PlanoResposta.parse((await ler(plano.id)).body).dados).toEqual(plano);
  });
});

describe('/plataforma/planos · concorrência (S2.3)', () => {
  it('dois PATCH simultâneos com a mesma versao: um 200, o outro 409 estado_alterado; uma auditoria', async () => {
    const plano = await planoNovo();

    const respostas = await Promise.all([
      editar(plano.id, { versao: 1, nome: 'Primeiro', mensalidade: '20.00' }),
      editar(plano.id, { versao: 1, nome: 'Segundo', mensalidade: '30.00' }),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    const perdedora = respostas.find((r) => r.status === 409);
    const vencedora = respostas.find((r) => r.status === 200);
    if (perdedora === undefined || vencedora === undefined) throw new Error('sem vencedora e perdedora');
    expect(erroDe(perdedora)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: 2 } });
    const gravado = PlanoResposta.parse((await ler(plano.id)).body).dados;
    expect(gravado).toEqual(PlanoResposta.parse(vencedora.body).dados);
    expect(gravado.versao).toBe(2);
    expect(await auditoriasDoPlano('plataforma.plano.alterado', plano.id)).toHaveLength(1);
  });
});

describe('/plataforma/planos · efeito numa empresa assinante (S2.3, RN-23)', () => {
  /** Empresa com um admin_empresa logado e assinatura vigente do plano com `modulos`. */
  async function empresaAssinante(
    modulos: readonly Modulo[],
  ): Promise<{ sessao: SessaoWeb; planoId: string; empresa: string }> {
    const empresa = await criarEmpresa();
    const usuario = await criarUsuario();
    await vincular(empresa, usuario.id, { papel: 'admin_empresa' });
    const assinatura = await assinar({ organizacaoId: empresa }, { modulos });
    const sessao = await entrar(app, usuario.email);
    return { sessao, planoId: await planoDaAssinatura(assinatura), empresa };
  }

  async function modulosDaEmpresa(sessao: SessaoWeb): Promise<readonly string[] | undefined> {
    const resposta = await lerMe(app, sessao.sid);
    expect(resposta.status).toBe(200);
    return MeResposta.parse(resposta.body).dados.organizacaoAtiva?.modulos;
  }

  /** Os sempre ativos + os do plano, na ordem do catálogo (como o /auth/me devolve). */
  function esperados(doPlano: readonly Modulo[]): Modulo[] {
    const ativos = new Set<Modulo>([...MODULOS_SEMPRE_ATIVOS, ...doPlano]);
    return MODULOS.filter((modulo) => ativos.has(modulo));
  }

  it('ativo=false no plano não muda os módulos da empresa que já o assina', async () => {
    const cena = await empresaAssinante(['dre', 'fiscal']);
    expect(await modulosDaEmpresa(cena.sessao)).toEqual(esperados(['dre', 'fiscal']));

    const resposta = await editar(cena.planoId, { versao: 1, ativo: false });

    expect(PlanoResposta.parse(resposta.body).dados).toMatchObject({
      ativo: false,
      modulos: ['dre', 'fiscal'],
    });
    expect(await modulosDaEmpresa(cena.sessao)).toEqual(esperados(['dre', 'fiscal']));
    expect(await auditoriasDoPlano('plataforma.plano.modulo_retirado', cena.planoId)).toEqual([]);
  });

  it('retirar um módulo com confirmarImpacto: some do /auth/me na requisição seguinte e grava as duas auditorias', async () => {
    const cena = await empresaAssinante(['dre', 'fiscal']);
    expect(await modulosDaEmpresa(cena.sessao)).toEqual(esperados(['dre', 'fiscal']));

    const resposta = await editar(cena.planoId, { versao: 1, modulos: ['fiscal'], confirmarImpacto: true });

    expect(resposta.status).toBe(200);
    expect(await modulosDaEmpresa(cena.sessao)).toEqual(esperados(['fiscal']));
    const alteradas = await auditoriasDoPlano('plataforma.plano.alterado', cena.planoId);
    expect(alteradas).toHaveLength(1);
    expect(alteradas[0]).toMatchObject({
      organizacaoId: null,
      entidadeTipo: 'plano',
      antes: { modulos: ['dre', 'fiscal'], versao: 1 },
      depois: { modulos: ['fiscal'], versao: 2 },
    });
    const retiradas = await auditoriasDoPlano('plataforma.plano.modulo_retirado', cena.planoId);
    expect(retiradas).toEqual([
      expect.objectContaining({
        organizacaoId: null,
        entidadeTipo: 'plano',
        depois: { retirados: ['dre'], assinaturasVigentes: 1, versao: 2 },
      }),
    ]);
  });

  it('sem confirmarImpacto, a retirada é recusada (409) e o /auth/me da empresa não muda', async () => {
    const cena = await empresaAssinante(['dre']);

    const resposta = await editar(cena.planoId, { versao: 1, modulos: [] });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'plano_com_assinaturas',
      detalhes: { assinaturasVigentes: 1 },
    });
    expect(await modulosDaEmpresa(cena.sessao)).toEqual(esperados(['dre']));
    expect(await auditoriasDoPlano('plataforma.plano.alterado', cena.planoId)).toEqual([]);
  });

  it('incluir módulo não pede confirmarImpacto e aparece no /auth/me na requisição seguinte', async () => {
    const cena = await empresaAssinante(['dre']);

    const resposta = await editar(cena.planoId, { versao: 1, modulos: ['dre', 'bancario'] });

    expect(resposta.status).toBe(200);
    expect(await modulosDaEmpresa(cena.sessao)).toEqual(esperados(['dre', 'bancario']));
    expect(await auditoriasDoPlano('plataforma.plano.modulo_retirado', cena.planoId)).toEqual([]);
  });
});
