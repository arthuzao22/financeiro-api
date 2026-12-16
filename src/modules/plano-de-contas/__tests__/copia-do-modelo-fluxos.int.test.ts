// S3.3 · cópia do modelo (docs/04 P10, D44) pelos fluxos de ponta a ponta, no Postgres real:
// autocadastro → confirmar → aprovar copia; a criação espera a troca do modelo (trava exclusiva
// segurada à mão, conferida em pg_locks) e recebe a versão gravada depois; dois aprovar
// simultâneos copiam uma vez só; o plano copiado é legível pela empresa e o modelo não; o admin
// sem 2FA não cria nada.
import { setTimeout as esperar } from 'node:timers/promises';
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { comoApp, dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  auditoriasDo,
  banco,
  criarEmpresa,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { SENHA_NOVA, tokenDoTexto } from '../../auth/__tests__/cenario-de-senha.js';
import {
  cadastrar,
  cadastroDoEmail,
  cnpjNovo,
  confirmar,
  corpoDoCadastro,
  emailDoCadastro,
  montarWorkerDoCadastro,
} from '../../cadastro/__tests__/cenario-de-cadastro.js';
import { emailNovo } from '../../equipe/__tests__/cenario-de-equipe.js';
import { OrganizacaoDaPlataformaSchema } from '../../plataforma/openapi/plataforma-empresas.respostas.js';
import {
  criarAdmin,
  encerrarDono,
  entrarComoAdmin,
} from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { ModeloSchema } from '../openapi/modelo-da-plataforma.respostas.js';
import { TRAVA_DO_MODELO } from '../repositories/modelo.repository.js';

const ROTA_EMPRESAS = '/api/v1/plataforma/organizacoes';
const ROTA_MODELO = '/api/v1/plataforma/modelo-plano-de-contas';
const ACAO = 'plano_de_contas.copiado';
const TOTAIS_DO_MODELO = { linhas: 12, categorias: 82 };
const SEM_PLANO = { linhas: 0, categorias: 0 };
const TENTATIVAS_DE_ESPERA = 250;
const INTERVALO_DE_ESPERA_MS = 20;
const SUFIXO = ' (pós-trava)';
const ModeloResposta = z.object({ dados: ModeloSchema.strict() }).strict();
const OrganizacaoResposta = z.object({ dados: OrganizacaoDaPlataformaSchema.strict() }).strict();
type Modelo = z.infer<typeof ModeloSchema>;

const worker = montarWorkerDoCadastro();

let app: Express;
let admin: SessaoWeb;
let adminId: string;
let original: Modelo;

function definido<T>(valor: T | null | undefined): T {
  if (valor === null || valor === undefined) throw new Error('esperava um valor');
  return valor;
}

function postarComo(sessao: SessaoWeb, caminho: string): request.Test {
  return request(app)
    .post(`${ROTA_EMPRESAS}${caminho}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`);
}

async function criarPelaPlataforma(sessao: SessaoWeb = admin, documento = cnpjNovo()): Promise<Response> {
  return postarComo(sessao, '').send({
    razaoSocial: 'Empresa dos Fluxos Ltda',
    nomeFantasia: `Fluxo ${novoUuidV7().slice(-6)}`,
    documento,
    adminEmail: emailNovo(),
    adminNome: 'Dona da Empresa',
  });
}

function idDa(resposta: Response): string {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return OrganizacaoResposta.parse(resposta.body).dados.id;
}

async function lerModelo(): Promise<Modelo> {
  const resposta = await request(app).get(ROTA_MODELO).set('Cookie', `sid=${admin.sid}`);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return ModeloResposta.parse(resposta.body).dados;
}

/** Devolve o modelo ao original (é global: os outros arquivos contam com ele). */
async function restaurarModelo(): Promise<void> {
  const atual = await lerModelo();
  if (atual.versao === original.versao) return;
  const resposta = await request(app)
    .put(ROTA_MODELO)
    .set('Cookie', `sid=${admin.sid}`)
    .set('X-CSRF-Token', admin.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`)
    .send({ versao: atual.versao, linhas: original.linhas, categorias: original.categorias });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
}

async function totaisDa(organizacaoId: string): Promise<{ linhas: number; categorias: number }> {
  return banco.comSistema(async (tx) => ({
    linhas: await tx.linhaDre.count({ where: { organizacaoId } }),
    categorias: await tx.categoria.count({ where: { organizacaoId } }),
  }));
}

async function nomeDaCategoria(organizacaoId: string, codigo: string): Promise<string> {
  const categoria = await banco.comSistema(async (tx) =>
    tx.categoria.findFirstOrThrow({ where: { organizacaoId, codigo }, select: { nome: true } }),
  );
  return categoria.nome;
}

async function copiasDa(organizacaoId: string, usuarioId = adminId): Promise<{ depois: unknown }[]> {
  return (await auditoriasDo(usuarioId, ACAO)).filter((a) => a.entidadeId === organizacaoId);
}

beforeAll(async () => {
  app = novaApp();
  const usuario = await criarAdmin();
  adminId = usuario.id;
  admin = await entrarComoAdmin(app, usuario.email);
  original = await lerModelo();
});

afterAll(async () => {
  await restaurarModelo();
  await encerrarDono();
  await encerrarPools();
  await encerrarTudo();
});

describe('Autocadastro pela rota até a aprovação (S3.3)', () => {
  async function cadastroConfirmado(): Promise<string> {
    const email = emailDoCadastro();
    const pedido = await cadastrar(app, corpoDoCadastro({ email }));
    expect(pedido.status, JSON.stringify(pedido.body)).toBe(202);
    const cadastro = definido(await cadastroDoEmail(email));
    const carta = definido(await worker.verificacao.preparar(cadastro.usuarioId));
    const confirmado = await confirmar(app, { token: tokenDoTexto(carta.texto), senha: SENHA_NOVA });
    expect(confirmado.status, JSON.stringify(confirmado.body)).toBe(200);
    expect(definido(await cadastroDoEmail(email)).status).toBe('pendente');
    return cadastro.organizacaoId;
  }

  it('POST /cadastro → confirmar → pendente sem plano → aprovar copia 12/82 e audita plano_de_contas.copiado', async () => {
    const id = await cadastroConfirmado();
    expect(await totaisDa(id)).toEqual(SEM_PLANO);
    expect(await copiasDa(id)).toEqual([]);

    const aprovada = await postarComo(admin, `/${id}/aprovar`).send({ versao: 1 });
    expect(aprovada.status, JSON.stringify(aprovada.body)).toBe(200);
    expect(aprovada.body).toMatchObject({ dados: { status: 'ativa' } });
    expect(await totaisDa(id)).toEqual(TOTAIS_DO_MODELO);
    expect(await copiasDa(id)).toEqual([
      expect.objectContaining({
        organizacaoId: id,
        entidadeTipo: 'plano_de_contas',
        depois: { versaoDoModelo: original.versao, totalLinhas: 12, totalCategorias: 82 },
      }),
    ]);
  });
});

describe('Criação esperando a troca do modelo (S3.3)', () => {
  /** Espera (por consulta, sem sleep fixo) alguém ficar parado na trava compartilhada do modelo. */
  async function esperarCopiaNaTrava(): Promise<void> {
    for (let tentativa = 0; tentativa < TENTATIVAS_DE_ESPERA; tentativa++) {
      const { rows } = await dono.query<{ esperando: boolean }>(
        `select exists (
           select 1 from pg_locks
            where locktype = 'advisory' and not granted and mode = 'ShareLock'
              and classid::bigint = (hashtext($1)::bigint & 4294967295) and objid = 0
         ) as esperando`,
        [TRAVA_DO_MODELO],
      );
      if (rows[0]?.esperando === true) return;
      await esperar(INTERVALO_DE_ESPERA_MS);
    }
    throw new Error('a criação não chegou a esperar a trava do modelo');
  }

  it('trava exclusiva segurada: a criação espera (pg_locks) e recebe o modelo gravado depois do COMMIT', async () => {
    const segurando = await dono.connect();
    let criacao: Promise<Response> | undefined;
    try {
      await segurando.query('begin');
      await segurando.query('select pg_advisory_xact_lock(hashtext($1), 0)', [TRAVA_DO_MODELO]);
      criacao = criarPelaPlataforma();
      await esperarCopiaNaTrava();
      const alteradas = await segurando.query(
        `update modelo_categorias set nome = nome || $1 where codigo = '1.01'`,
        [SUFIXO],
      );
      expect(alteradas.rowCount).toBe(1);
      await segurando.query('commit');
    } catch (erro) {
      await segurando.query('rollback');
      throw erro;
    } finally {
      segurando.release(true);
    }
    try {
      const id = idDa(await definido(criacao));
      const modeloNovo = await lerModelo();
      expect(modeloNovo.versao).not.toBe(original.versao);
      expect(await nomeDaCategoria(id, '1.01')).toMatch(/ \(pós-trava\)$/u);
      expect(await totaisDa(id)).toEqual(TOTAIS_DO_MODELO);
      expect((await copiasDa(id))[0]?.depois).toMatchObject({ versaoDoModelo: modeloNovo.versao });
    } finally {
      await restaurarModelo();
    }
  });
});

describe('Aprovações simultâneas (S3.3)', () => {
  it('dois aprovar da mesma pendente: um 200, o outro 409; uma cópia só (12 linhas) e uma auditoria', async () => {
    const id = await criarEmpresa({ status: 'pendente' });
    const respostas = await Promise.all([
      postarComo(admin, `/${id}/aprovar`).send({ versao: 1 }),
      postarComo(admin, `/${id}/aprovar`).send({ versao: 1 }),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    const recusada = definido(respostas.find((r) => r.status === 409));
    expect(['estado_alterado', 'transicao_invalida']).toContain(erroDe(recusada).codigo);
    expect(await totaisDa(id)).toEqual(TOTAIS_DO_MODELO);
    expect(await copiasDa(id)).toHaveLength(1);
  });
});

describe('Quem lê o plano copiado (S3.3)', () => {
  it('admin com 2FA cria: a empresa lê o próprio plano (RLS) e não lê o modelo', async () => {
    const id = idDa(await criarPelaPlataforma());
    const vistas = await comoApp({ organizacaoId: id }, async (conexao) => {
      const contar = async (tabela: string): Promise<number> => {
        const { rows } = await conexao.query<{ n: number }>(`select count(*)::int as n from ${tabela}`);
        return rows[0]?.n ?? -1;
      };
      return {
        linhas: await contar('linhas_dre'),
        categorias: await contar('categorias'),
        modeloLinhas: await contar('modelo_linhas_dre'),
        modeloCategorias: await contar('modelo_categorias'),
      };
    });
    expect(vistas).toEqual({ ...TOTAIS_DO_MODELO, modeloLinhas: 0, modeloCategorias: 0 });
  });

  it('admin sem 2FA → 403 segundo_fator_nao_cadastrado; nenhuma empresa nem plano gravados', async () => {
    const semSegundoFator = await criarAdmin();
    const sessao = await entrar(app, semSegundoFator.email);
    const documento = cnpjNovo();
    const resposta = await criarPelaPlataforma(sessao, documento);
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(403);
    expect(erroDe(resposta).codigo).toBe('segundo_fator_nao_cadastrado');
    const criadas = await banco.comSistema(async (tx) => tx.organizacao.count({ where: { documento } }));
    expect(criadas).toBe(0);
    expect(await auditoriasDo(semSegundoFator.id, ACAO)).toEqual([]);
  });
});
