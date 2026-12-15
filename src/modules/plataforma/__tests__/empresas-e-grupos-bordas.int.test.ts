// S2.4b · bordas de /plataforma/organizacoes e /plataforma/grupos no Postgres real (docs/04 P08,
// D36 j e k): corridas com a mesma versão e a mesma titular, efeito da suspensão nas sessões (só a
// empresa suspensa cai; volta com novo login depois de reativar), destituição do gestor cortando o
// `contextoGrupo` na requisição seguinte, rejeitada terminal, documento fora do erro e da
// auditoria, e DTO com exatamente as chaves do `contrato/openapi.json`.
import { readFileSync } from 'node:fs';
import cookieParser from 'cookie-parser';
import express, { type RequestHandler, Router } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { App } from '../../../app.js';
import { Env } from '../../../config/env.js';
import { type Container, montarContainer } from '../../../container.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { tratarErros } from '../../../middlewares/erros.js';
import { requestId } from '../../../middlewares/request-id.js';
import {
  assinar,
  auditoriasDo,
  banco,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  lerMe,
  SEGREDO_COOKIE,
  type SessaoWeb,
  trocar,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { emailNovo } from '../../equipe/__tests__/cenario-de-equipe.js';
import { criarAdmin, encerrarDono, entrarComoAdmin } from './cenario-de-plataforma.js';

const ORGANIZACOES = '/api/v1/plataforma/organizacoes';
const GRUPOS = '/api/v1/plataforma/grupos';
const JUSTIFICATIVA = 'Inadimplência há mais de 60 dias';

const containers: Container[] = [];
let real: express.Express;
let teste: express.Express;
let admin: SessaoWeb;
let adminId: string;

const ok: RequestHandler = (req, res) => {
  res.json({ grupoId: req.grupoId ?? null });
};

/** App real e app de teste com `/teste/consolidado` na cadeia real (`contextoGrupo`), mesmo container. */
function montarApps(): void {
  const container = montarContainer(
    Env.carregar({
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      LOG_LEVEL: 'silent',
      COOKIE_SEGREDO: SEGREDO_COOKIE,
      LIMITE_REQUISICOES_POR_MINUTO: '10000',
    }),
  );
  containers.push(container);
  const m = container.middlewares;
  const rotas = Router().get('/consolidado', m.autenticar, m.csrf, m.contextoGrupo, ok);
  teste = express()
    .use(requestId())
    .use(express.json())
    .use(cookieParser())
    .use('/teste', rotas)
    .use(tratarErros(container.rastreador));
  real = new App(container).montar();
}

beforeAll(async () => {
  montarApps();
  const usuario = await criarAdmin();
  adminId = usuario.id;
  admin = await entrarComoAdmin(real, usuario.email);
});

afterAll(async () => {
  await Promise.all(containers.splice(0).map(async (c) => c.banco.encerrar()));
  await encerrarDono();
  await encerrarTudo();
});

function escrever(metodo: 'post' | 'delete', url: string): request.Test {
  const cliente = request(real);
  const pedido = metodo === 'post' ? cliente.post(url) : cliente.delete(url);
  return pedido
    .set('Cookie', `sid=${admin.sid}`)
    .set('X-CSRF-Token', admin.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`);
}

async function transicionar(empresa: string, acao: string, corpo: object): Promise<Response> {
  return escrever('post', `${ORGANIZACOES}/${empresa}/${acao}`).send(corpo);
}

async function suspender(empresa: string, versao: number): Promise<Response> {
  return transicionar(empresa, 'suspender', { versao, justificativa: JUSTIFICATIVA });
}

async function ler(url: string): Promise<Response> {
  return request(real).get(url).set('Cookie', `sid=${admin.sid}`);
}

const OrganizacaoMinima = z.object({ dados: z.object({ status: z.string(), versao: z.number() }) });

async function estadoDa(empresa: string): Promise<{ status: string; versao: number }> {
  return OrganizacaoMinima.parse((await ler(`${ORGANIZACOES}/${empresa}`)).body).dados;
}

const GrupoMinimo = z.object({ dados: z.object({ id: z.string() }) });

async function criarGrupoPelaApi(titularOrganizacaoId: string): Promise<string> {
  const resposta = await escrever('post', GRUPOS).send({ nome: 'Grupo Bordas', titularOrganizacaoId });
  expect(resposta.status).toBe(201);
  return GrupoMinimo.parse(resposta.body).dados.id;
}

async function gruposDaTitular(titular: string): Promise<number> {
  const linhas = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ total: bigint }[]>`
      select count(*) as total from grupos_economicos where titular_organizacao_id = ${titular}::uuid`,
  );
  return Number(linhas[0]?.total ?? 0n);
}

async function auditoriasDaEmpresa(acao: string, empresa: string): Promise<unknown[]> {
  return (await auditoriasDo(adminId, acao)).filter((a) => a.entidadeId === empresa);
}

function codigosDe(respostas: readonly Response[]): string[] {
  return respostas.filter((r) => r.status === 409).map((r) => erroDe(r).codigo);
}

describe('Corridas (S2.4b): trava otimista e trava da empresa', () => {
  it('suspender × reativar ao mesmo tempo com a mesma versão → suspender 200, reativar 409; uma auditoria', async () => {
    const empresa = await criarEmpresa();

    const [suspensa, reativada] = await Promise.all([
      suspender(empresa, 1),
      transicionar(empresa, 'reativar', { versao: 1 }),
    ]);

    expect(suspensa.status).toBe(200);
    expect(reativada.status).toBe(409);
    expect(['estado_alterado', 'transicao_invalida']).toContain(erroDe(reativada).codigo);
    expect(await estadoDa(empresa)).toEqual({ status: 'suspensa', versao: 2 });
    expect(await auditoriasDaEmpresa('plataforma.organizacao.reativada', empresa)).toEqual([]);
  });

  it('dois suspender com a mesma versão (chaves diferentes) → um 200, o outro 409 estado_alterado', async () => {
    const empresa = await criarEmpresa();

    const respostas = await Promise.all([suspender(empresa, 1), suspender(empresa, 1)]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(codigosDe(respostas)).toEqual(['estado_alterado']);
    expect(await estadoDa(empresa)).toEqual({ status: 'suspensa', versao: 2 });
    expect(await auditoriasDaEmpresa('plataforma.organizacao.suspensa', empresa)).toHaveLength(1);
  });

  it('RN-17: aprovar × rejeitar a mesma pendente ao mesmo tempo → um 200, o outro 409 estado_alterado', async () => {
    const empresa = await criarEmpresa({ status: 'pendente' });

    const respostas = await Promise.all([
      transicionar(empresa, 'aprovar', { versao: 1 }),
      transicionar(empresa, 'rejeitar', { versao: 1, justificativa: 'Documentação não confere' }),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(codigosDe(respostas)).toEqual(['estado_alterado']);
    expect(['ativa', 'rejeitada']).toContain((await estadoDa(empresa)).status);
    expect((await estadoDa(empresa)).versao).toBe(2);
  });

  it('dois grupos criados ao mesmo tempo com a mesma titular → um 201, o outro 409 empresa_em_outro_grupo', async () => {
    const titular = await criarEmpresa();
    const criar = async (nome: string): Promise<Response> =>
      escrever('post', GRUPOS).send({ nome, titularOrganizacaoId: titular });

    const respostas = await Promise.all([criar('Grupo A'), criar('Grupo B')]);

    expect(respostas.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(codigosDe(respostas)).toEqual(['empresa_em_outro_grupo']);
    expect(await gruposDaTitular(titular)).toBe(1);
  });
});

describe('Suspender e reativar: efeito nas sessões (S2.4b)', () => {
  it('derruba só a sessão com a empresa ativa; a sessão em outra empresa do mesmo usuário segue', async () => {
    const usuario = await criarUsuario();
    const [suspensa, outra] = [await criarEmpresa(), await criarEmpresa()];
    await vincular(suspensa, usuario.id);
    await vincular(outra, usuario.id);
    const naSuspensa = await entrar(real, usuario.email);
    const naOutra = await entrar(real, usuario.email);
    expect((await trocar(real, naOutra, outra)).status).toBe(200);
    expect(naSuspensa.me.organizacaoAtiva?.organizacaoId).toBe(suspensa);

    expect((await suspender(suspensa, 1)).status).toBe(200);

    expect((await lerMe(real, naSuspensa.sid)).status).toBe(401);
    expect((await lerMe(real, naOutra.sid)).status).toBe(200);
    const [auditoria] = await auditoriasDaEmpresa('plataforma.organizacao.suspensa', suspensa);
    expect(auditoria).toMatchObject({ depois: { sessoesRevogadas: 1 } });
  });

  it('depois de suspensa: login novo não abre nela e trocar para ela → 404; reativada, o login novo volta a abrir', async () => {
    const usuario = await criarUsuario();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id);
    expect((await suspender(empresa, 1)).status).toBe(200);

    const depois = await entrar(real, usuario.email);
    expect(depois.me.organizacaoAtiva).toBeNull();
    expect(depois.me.vinculos).toEqual([]);
    const troca = await trocar(real, depois, empresa);
    expect(troca.status).toBe(404);
    expect(erroDe(troca).codigo).toBe('nao_encontrado');

    expect((await transicionar(empresa, 'reativar', { versao: 2 })).status).toBe(200);
    const deNovo = await entrar(real, usuario.email);
    expect(deNovo.me.organizacaoAtiva?.organizacaoId).toBe(empresa);
    expect((await lerMe(real, deNovo.sid)).status).toBe(200);
  });

  it('com outra empresa ativa: o login novo cai na outra e trocar para a suspensa → 404', async () => {
    const usuario = await criarUsuario();
    const [suspensa, outra] = [await criarEmpresa(), await criarEmpresa()];
    await vincular(suspensa, usuario.id);
    await vincular(outra, usuario.id);
    expect((await suspender(suspensa, 1)).status).toBe(200);

    const sessao = await entrar(real, usuario.email);

    expect(sessao.me.organizacaoAtiva?.organizacaoId).toBe(outra);
    expect((await trocar(real, sessao, suspensa)).status).toBe(404);
  });
});

describe('Destituir gestor corta o contextoGrupo (S2.4b, RN-16, D36 k)', () => {
  it('RN-16: destituído perde o consolidado na requisição seguinte (403 sem_vinculo_grupo); nomeado de novo volta', async () => {
    const titular = await criarEmpresa();
    const grupoId = await criarGrupoPelaApi(titular);
    await assinar({ grupoId }, { modulos: ['grupos'] });
    const gestor = await criarUsuario();
    await vincular(titular, gestor.id);
    const nomear = async (): Promise<Response> =>
      escrever('post', `${GRUPOS}/${grupoId}/gestores`).send({ email: gestor.email });
    expect((await nomear()).status).toBe(200);
    const sessao = await entrar(real, gestor.email);
    const consolidado = async (): Promise<Response> =>
      request(teste).get('/teste/consolidado').set('Cookie', `sid=${sessao.sid}`);
    expect((await consolidado()).body).toEqual({ grupoId });

    expect((await escrever('delete', `${GRUPOS}/${grupoId}/gestores/${gestor.id}`).send()).status).toBe(200);

    const cortado = await consolidado();
    expect(cortado.status).toBe(403);
    expect(erroDe(cortado).codigo).toBe('sem_vinculo_grupo');
    expect((await lerMe(real, sessao.sid)).status).toBe(200);

    expect((await nomear()).status).toBe(200);
    const devolvido = await consolidado();
    expect(devolvido.status).toBe(200);
    expect(devolvido.body).toEqual({ grupoId });
  });
});

describe('Rejeitada é terminal (S2.4b, D36 j)', () => {
  it.each([
    ['aprovar', {}],
    ['suspender', { justificativa: JUSTIFICATIVA }],
    ['reativar', {}],
    ['rejeitar', { justificativa: 'Rejeitar de novo não pode' }],
  ] as const)('%s depois de rejeitada → 409 transicao_invalida e nada muda', async (acao, extra) => {
    const empresa = await criarEmpresa({ status: 'rejeitada' });

    const resposta = await transicionar(empresa, acao, { versao: 1, ...extra });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('transicao_invalida');
    expect(await estadoDa(empresa)).toEqual({ status: 'rejeitada', versao: 1 });
  });
});

/** CNPJ válido e aleatório (módulo 11), sem máscara. */
function cnpjNovo(): string {
  const digito = (base: string): string => {
    const pesos =
      base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = base.split('').reduce((total, c, i) => total + Number(c) * (pesos[i] ?? 0), 0);
    const resto = soma % 11;
    return String(resto < 2 ? 0 : 11 - resto);
  };
  const base = Array.from({ length: 12 }, () => String(Math.floor(Math.random() * 10))).join('');
  const comDv1 = base + digito(base);
  return comDv1 + digito(comDv1);
}

function corpoDeCriacao(documento: string): Record<string, string> {
  return {
    razaoSocial: 'Mercado Bordas Ltda',
    nomeFantasia: `Mercado ${novoUuidV7().slice(-6)}`,
    documento,
    adminEmail: emailNovo(),
    adminNome: 'Primeiro Admin',
  };
}

const CriadaResposta = z.object({ dados: z.object({ id: z.string() }) });

describe('Criar empresa: documento fora do erro e da auditoria (S2.4b, RN-18)', () => {
  it('documento repetido → 409 organizacao_documento_existente sem detalhes nem o documento na mensagem', async () => {
    const cnpj = cnpjNovo();
    expect((await escrever('post', ORGANIZACOES).send(corpoDeCriacao(cnpj))).status).toBe(201);

    const repetida = await escrever('post', ORGANIZACOES).send(corpoDeCriacao(cnpj));

    expect(repetida.status).toBe(409);
    expect(erroDe(repetida)).toMatchObject({ codigo: 'organizacao_documento_existente', detalhes: {} });
    expect(JSON.stringify(repetida.body)).not.toContain(cnpj);
  });

  it('RN-18: a auditoria da criação não leva o documento (nem com nem sem máscara)', async () => {
    const cnpj = cnpjNovo();
    const resposta = await escrever('post', ORGANIZACOES).send(corpoDeCriacao(cnpj));
    expect(resposta.status).toBe(201);
    const { id } = CriadaResposta.parse(resposta.body).dados;

    const auditorias = await auditoriasDaEmpresa('plataforma.organizacao.criada', id);

    expect(auditorias).toHaveLength(1);
    const texto = JSON.stringify(auditorias);
    expect(texto).not.toContain(cnpj);
    expect(texto).not.toContain('documento');
  });

  it('reenviarConvite depois do convite aceito (sem admin convidado) → 409 sem_convite_pendente', async () => {
    const empresa = await criarEmpresa();
    const ativo = await criarUsuario();
    await vincular(empresa, ativo.id, { papel: 'admin_empresa' });

    const resposta = await escrever('post', `${ORGANIZACOES}/${empresa}/convite`).send();

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('sem_convite_pendente');
  });
});

// ---- DTO × contrato/openapi.json ----

const No = z.record(z.string(), z.unknown());
const contrato: unknown = JSON.parse(
  readFileSync(new URL('../../../../contrato/openapi.json', import.meta.url), 'utf8'),
);

function descer(no: unknown, trilha: readonly string[]): unknown {
  return trilha.reduce<unknown>((atual, chave) => No.parse(atual)[chave], no);
}

/** O schema de `dados` na resposta da operação (sem `$ref`: o gerador escreve os schemas em linha). */
function dadosDoContrato(caminho: string, metodo: string, status: string): unknown {
  const resposta = ['paths', caminho, metodo, 'responses', status, 'content', 'application/json'];
  return descer(contrato, [...resposta, 'schema', 'properties', 'dados']);
}

function chavesDe(schema: unknown): string[] {
  return Object.keys(No.parse(descer(schema, ['properties']))).sort();
}

function chavesDoObjeto(valor: unknown): string[] {
  return Object.keys(No.parse(valor)).sort();
}

const Envelope = z.object({ dados: z.unknown() });
const EnvelopeDeLista = z.object({ dados: z.array(z.unknown()).min(1) });

describe('DTO com exatamente as chaves do contrato (S2.4b)', () => {
  it('organização: criar, obter, listar e transição devolvem só as chaves documentadas', async () => {
    const criada = await escrever('post', ORGANIZACOES).send(corpoDeCriacao(cnpjNovo()));
    const { id } = CriadaResposta.parse(criada.body).dados;
    const esperadas = chavesDe(dadosDoContrato('/plataforma/organizacoes/{id}', 'get', '200'));

    expect(chavesDe(dadosDoContrato('/plataforma/organizacoes', 'post', '201'))).toEqual(esperadas);
    expect(chavesDoObjeto(Envelope.parse(criada.body).dados)).toEqual(esperadas);
    expect(chavesDoObjeto(Envelope.parse((await ler(`${ORGANIZACOES}/${id}`)).body).dados)).toEqual(
      esperadas,
    );
    const lista = EnvelopeDeLista.parse((await ler(`${ORGANIZACOES}?limite=1`)).body);
    expect(chavesDe(descer(dadosDoContrato('/plataforma/organizacoes', 'get', '200'), ['items']))).toEqual(
      esperadas,
    );
    expect(chavesDoObjeto(lista.dados[0])).toEqual(esperadas);
    const suspensa = await suspender(id, 1);
    expect(chavesDoObjeto(Envelope.parse(suspensa.body).dados)).toEqual(esperadas);
    expect(JSON.stringify(suspensa.body)).not.toContain('justificativa');
  });

  it('grupo detalhado (empresas e gestores) e lista de grupos: só as chaves documentadas', async () => {
    const titular = await criarEmpresa();
    const grupoId = await criarGrupoPelaApi(titular);
    const gestor = await criarUsuario();
    await escrever('post', `${GRUPOS}/${grupoId}/gestores`).send({ email: gestor.email });
    const contratoDoGrupo = dadosDoContrato('/plataforma/grupos/{id}', 'get', '200');

    const grupo = No.parse(Envelope.parse((await ler(`${GRUPOS}/${grupoId}`)).body).dados);

    expect(chavesDoObjeto(grupo)).toEqual(chavesDe(contratoDoGrupo));
    const empresas = z.array(z.unknown()).min(1).parse(grupo.empresas);
    const gestores = z.array(z.unknown()).min(1).parse(grupo.gestores);
    const itemDe = (campo: string): string[] =>
      chavesDe(descer(contratoDoGrupo, ['properties', campo, 'items']));
    expect(chavesDoObjeto(empresas[0])).toEqual(itemDe('empresas'));
    expect(chavesDoObjeto(gestores[0])).toEqual(itemDe('gestores'));
    const lista = EnvelopeDeLista.parse((await ler(`${GRUPOS}?limite=1`)).body);
    const itemDaLista = descer(dadosDoContrato('/plataforma/grupos', 'get', '200'), ['items']);
    expect(chavesDoObjeto(lista.dados[0])).toEqual(chavesDe(itemDaLista));
  });
});
