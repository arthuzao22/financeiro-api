// S3.2 · /plataforma/modelo-plano-de-contas no Postgres real (docs/04 P10, D44): smoke do caminho
// feliz (leitura do modelo inicial, troca, mesmo conteúdo sem gravar, versão velha, regra entre
// itens) e restauração do modelo original no fim. Os cenários de borda ficam com o QA.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  auditoriasDo,
  encerrarTudo,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import {
  criarAdmin,
  encerrarDono,
  entrarComoAdmin,
} from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { ModeloDoPlanoDeContas } from '../../../domain/plano-de-contas/modelo-do-plano-de-contas.js';
import { ModeloSchema } from '../openapi/modelo-da-plataforma.respostas.js';
import { TrocarModeloValidator } from '../validators/trocar-modelo.validator.js';

const ROTA = '/api/v1/plataforma/modelo-plano-de-contas';
const ACAO = 'plataforma.modelo_plano_de_contas.trocado';
const ModeloResposta = z.object({ dados: ModeloSchema.strict() }).strict();
type Modelo = z.infer<typeof ModeloSchema>;

let app: Express;
let admin: SessaoWeb;
let adminId: string;
let original: Modelo;

async function ler(): Promise<Modelo> {
  const resposta = await request(app).get(ROTA).set('Cookie', `sid=${admin.sid}`);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return ModeloResposta.parse(resposta.body).dados;
}

async function trocar(corpo: Record<string, unknown>): Promise<request.Response> {
  return request(app)
    .put(ROTA)
    .set('Cookie', `sid=${admin.sid}`)
    .set('X-CSRF-Token', admin.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`)
    .send(corpo);
}

/** O modelo sem a versão, como o PUT recebe. */
function conteudo(modelo: Modelo): { linhas: Modelo['linhas']; categorias: Modelo['categorias'] } {
  return { linhas: modelo.linhas, categorias: modelo.categorias };
}

beforeAll(async () => {
  app = novaApp();
  const usuario = await criarAdmin();
  adminId = usuario.id;
  admin = await entrarComoAdmin(app, usuario.email);
  original = await ler();
});

afterAll(async () => {
  const atual = await ler();
  if (atual.versao !== original.versao) {
    expect((await trocar({ versao: atual.versao, ...conteudo(original) })).status).toBe(200);
  }
  await encerrarDono();
  await encerrarTudo();
});

describe('/plataforma/modelo-plano-de-contas (S3.2)', () => {
  it('lê o modelo inicial: 12 linhas por ordem, 82 categorias por código, 11 funções', () => {
    expect(original.versao).toMatch(/^[0-9a-f]{64}$/);
    expect(original.linhas).toHaveLength(12);
    expect(original.categorias).toHaveLength(82);
    const ordens = original.linhas.map((l) => l.ordem);
    expect(ordens).toEqual([...ordens].sort((a, b) => a - b));
    expect(original.categorias.filter((c) => c.funcao !== null)).toHaveLength(11);
  });

  it('o modelo inicial passa no TrocarModeloValidator (formato) e no ModeloDoPlanoDeContas.validar (D44)', () => {
    const entrada = new TrocarModeloValidator().validar({ versao: original.versao, ...conteudo(original) });
    const validacao = ModeloDoPlanoDeContas.validar(entrada);
    expect(validacao.valido ? [] : validacao.problemas).toEqual([]);
  });

  it('mesmo conteúdo: 200 com o atual, sem gravar nem auditar', async () => {
    const antes = (await auditoriasDo(adminId, ACAO)).length;
    const resposta = await trocar({ versao: original.versao, ...conteudo(original) });
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    expect(ModeloResposta.parse(resposta.body).dados).toEqual(original);
    expect(await auditoriasDo(adminId, ACAO)).toHaveLength(antes);
  });

  it('troca o modelo, audita e recusa a versão velha (409 estado_alterado)', async () => {
    const categorias = original.categorias.map((c) => (c.codigo === '1.01' ? { ...c, nome: 'Vendas' } : c));
    const resposta = await trocar({ versao: original.versao, linhas: original.linhas, categorias });
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    const trocado = ModeloResposta.parse(resposta.body).dados;
    expect(trocado.versao).not.toBe(original.versao);
    expect(trocado.categorias.find((c) => c.codigo === '1.01')?.nome).toBe('Vendas');
    expect(await ler()).toEqual(trocado);

    const [auditoria] = await auditoriasDo(adminId, ACAO);
    expect(auditoria).toMatchObject({
      organizacaoId: null,
      entidadeTipo: 'modelo_plano_de_contas',
      antes: { versao: original.versao, totalLinhas: 12, totalCategorias: 82, ...conteudo(original) },
      depois: { versao: trocado.versao, totalLinhas: 12, totalCategorias: 82, ...conteudo(trocado) },
    });

    const velha = await trocar({ versao: original.versao, ...conteudo(original) });
    expect(velha.status).toBe(409);
    expect(erroDe(velha)).toMatchObject({ codigo: 'estado_alterado', detalhes: { versao: trocado.versao } });
  });

  it('regra entre itens: 422 modelo_invalido com os problemas, sem gravar', async () => {
    const atual = await ler();
    const categorias = atual.categorias.map((c) =>
      c.codigo === '1.01' ? { ...c, linhaDreCodigo: null } : c,
    );
    const resposta = await trocar({ versao: atual.versao, linhas: atual.linhas, categorias });
    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'modelo_invalido',
      detalhes: { problemas: [{ regra: 'linha_dre_obrigatoria', codigo: '1.01' }] },
    });
    expect((await ler()).versao).toBe(atual.versao);
  });
});
