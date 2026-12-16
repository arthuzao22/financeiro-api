// S3.2 · bordas de /plataforma/modelo-plano-de-contas no Postgres real (docs/04 P10, D44): acesso
// (401, 403 sem ser admin, 403 sem 2FA, 403 sem CSRF), Idempotency-Key (obrigatória, replay,
// conflito), limites do formato (400), cada regra entre itens pela API (422 sem gravar), corrida
// de dois PUTs com a mesma versão (um 200, um 409, nunca 500), auditoria completa e PUT só
// reordenando. O modelo é global: depois de cada teste, o original é restaurado.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PROFUNDIDADE_MAXIMA_RECUSADA } from '../../../domain/plano-de-contas/regras/profundidade-excedida.regra.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  auditoriasDo,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  type SessaoWeb,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import {
  criarAdmin,
  encerrarDono,
  entrarComoAdmin,
} from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { ModeloSchema } from '../openapi/modelo-da-plataforma.respostas.js';

const ROTA = '/api/v1/plataforma/modelo-plano-de-contas';
const ACAO = 'plataforma.modelo_plano_de_contas.trocado';
const ModeloResposta = z.object({ dados: ModeloSchema.strict() }).strict();
type Modelo = z.infer<typeof ModeloSchema>;
type Categoria = Modelo['categorias'][number];
type Linha = Modelo['linhas'][number];
type Corpo = Record<string, unknown>;

let app: Express;
let admin: SessaoWeb;
let adminId: string;
let original: Modelo;

async function ler(): Promise<Modelo> {
  const resposta = await request(app).get(ROTA).set('Cookie', `sid=${admin.sid}`);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return ModeloResposta.parse(resposta.body).dados;
}

interface OpcoesDoPut {
  readonly sessao?: SessaoWeb;
  readonly chave?: string | null;
  readonly csrf?: boolean;
}

function trocar(corpo: Corpo, opcoes: OpcoesDoPut = {}): request.Test {
  const sessao = opcoes.sessao ?? admin;
  const base = request(app).put(ROTA).set('Cookie', `sid=${sessao.sid}`);
  const comCsrf = opcoes.csrf === false ? base : base.set('X-CSRF-Token', sessao.csrf);
  const chave = opcoes.chave === undefined ? `chave-${novoUuidV7()}` : opcoes.chave;
  return chave === null ? comCsrf.send(corpo) : comCsrf.set('Idempotency-Key', chave).send(corpo);
}

/** O corpo do PUT com o conteúdo do modelo dado e a versão dele. */
function corpoDe(modelo: Modelo, mudanca: Partial<Omit<Modelo, 'versao'>> = {}): Corpo {
  return { versao: modelo.versao, linhas: modelo.linhas, categorias: modelo.categorias, ...mudanca };
}

/** As categorias do original com os campos trocados nas de código dado. */
function categoriasCom(mudancas: Readonly<Record<string, Partial<Categoria>>>): Categoria[] {
  return original.categorias.map((c) => ({ ...c, ...mudancas[c.codigo] }));
}

function linhasCom(mudancas: Readonly<Record<string, Partial<Linha>>>): Linha[] {
  return original.linhas.map((l) => ({ ...l, ...mudancas[l.codigo] }));
}

async function totalDeAuditorias(): Promise<number> {
  return (await auditoriasDo(adminId, ACAO)).length;
}

beforeAll(async () => {
  app = novaApp();
  const usuario = await criarAdmin();
  adminId = usuario.id;
  admin = await entrarComoAdmin(app, usuario.email);
  original = await ler();
});

afterEach(async () => {
  const atual = await ler();
  if (atual.versao === original.versao) return;
  const restaurado = await trocar({
    versao: atual.versao,
    linhas: original.linhas,
    categorias: original.categorias,
  });
  expect(restaurado.status, JSON.stringify(restaurado.body)).toBe(200);
  original = await ler();
});

afterAll(async () => {
  await encerrarDono();
  await encerrarTudo();
});

describe('/plataforma/modelo-plano-de-contas · acesso (S3.2)', () => {
  it('sem sessão: GET e PUT → 401 nao_autenticado', async () => {
    const lido = await request(app).get(ROTA);
    expect(lido.status).toBe(401);
    expect(erroDe(lido).codigo).toBe('nao_autenticado');
    const trocado = await request(app).put(ROTA).set('Idempotency-Key', `chave-${novoUuidV7()}`).send({});
    expect(trocado.status).toBe(401);
  });

  it('usuário de empresa (admin_empresa): GET e PUT → 403 somente_admin_plataforma, nada muda', async () => {
    const empresa = await criarEmpresa();
    const usuario = await criarUsuario();
    await vincular(empresa, usuario.id, { papel: 'admin_empresa' });
    const comum = await entrar(app, usuario.email);

    const lido = await request(app).get(ROTA).set('Cookie', `sid=${comum.sid}`);
    expect(lido.status).toBe(403);
    expect(erroDe(lido).codigo).toBe('somente_admin_plataforma');
    const corpo = corpoDe(original, { categorias: categoriasCom({ '1.01': { nome: 'Invasão' } }) });
    const trocado = await trocar(corpo, { sessao: comum });
    expect(trocado.status).toBe(403);
    expect(erroDe(trocado).codigo).toBe('somente_admin_plataforma');
    expect((await ler()).versao).toBe(original.versao);
  });

  it('admin da plataforma sem 2FA: GET e PUT → 403 segundo_fator_nao_cadastrado', async () => {
    const semSegundoFator = await entrar(app, (await criarAdmin()).email);
    const lido = await request(app).get(ROTA).set('Cookie', `sid=${semSegundoFator.sid}`);
    expect(lido.status).toBe(403);
    expect(erroDe(lido).codigo).toBe('segundo_fator_nao_cadastrado');
    const trocado = await trocar(corpoDe(original), { sessao: semSegundoFator });
    expect(trocado.status).toBe(403);
    expect(erroDe(trocado).codigo).toBe('segundo_fator_nao_cadastrado');
  });

  it('PUT sem X-CSRF-Token → 403 csrf_invalido, nada muda', async () => {
    const corpo = corpoDe(original, { categorias: categoriasCom({ '1.01': { nome: 'Sem CSRF' } }) });
    const resposta = await trocar(corpo, { csrf: false });
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('csrf_invalido');
    expect((await ler()).versao).toBe(original.versao);
  });
});

describe('/plataforma/modelo-plano-de-contas · Idempotency-Key (S3.2)', () => {
  it('sem Idempotency-Key → 400 idempotency_key_obrigatoria, nada muda', async () => {
    const corpo = corpoDe(original, { categorias: categoriasCom({ '1.01': { nome: 'Sem chave' } }) });
    const resposta = await trocar(corpo, { chave: null });
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('idempotency_key_obrigatoria');
    expect((await ler()).versao).toBe(original.versao);
  });

  it('mesma chave e mesmo corpo → replay com a mesma resposta; uma troca e uma auditoria só', async () => {
    const chave = `chave-${novoUuidV7()}`;
    const corpo = corpoDe(original, { categorias: categoriasCom({ '1.01': { nome: 'Replay' } }) });
    const antes = await totalDeAuditorias();

    const primeira = await trocar(corpo, { chave });
    const segunda = await trocar(corpo, { chave });

    expect(primeira.status, JSON.stringify(primeira.body)).toBe(200);
    expect(segunda.status).toBe(200);
    expect(segunda.headers['idempotent-replayed']).toBe('true');
    expect(segunda.body).toEqual(primeira.body);
    expect(await totalDeAuditorias()).toBe(antes + 1);
  });

  it('mesma chave com outro corpo → 409 idempotencia_conflito, sem trocar', async () => {
    const chave = `chave-${novoUuidV7()}`;
    expect((await trocar(corpoDe(original), { chave })).status).toBe(200);

    const outro = corpoDe(original, { categorias: categoriasCom({ '1.01': { nome: 'Outro corpo' } }) });
    const conflito = await trocar(outro, { chave });

    expect(conflito.status).toBe(409);
    expect(erroDe(conflito).codigo).toBe('idempotencia_conflito');
    expect((await ler()).versao).toBe(original.versao);
  });
});

const CATEGORIA_NOVA: Categoria = {
  codigo: 'x',
  nome: 'X',
  paiCodigo: null,
  natureza: 'patrimonial',
  analitica: true,
  linhaDreCodigo: null,
  funcao: null,
};

const LIMITES: readonly (readonly [string, () => Corpo])[] = [
  ['campo a mais no corpo', () => ({ ...corpoDe(original), ativo: true })],
  [
    'campo a mais na categoria',
    () => corpoDe(original, { categorias: original.categorias.map((c) => ({ ...c, id: c.codigo })) }),
  ],
  [
    '31 linhas',
    () =>
      corpoDe(original, {
        linhas: [
          ...original.linhas,
          ...Array.from({ length: 19 }, (_, i) => ({
            codigo: `extra_${String(i)}`,
            nome: 'Extra',
            ordem: 500 + i,
            tipo: 'subtotal' as const,
            sinal: null,
          })),
        ],
      }),
  ],
  [
    '201 categorias',
    () =>
      corpoDe(original, {
        categorias: [
          ...original.categorias,
          ...Array.from({ length: 201 - original.categorias.length }, (_, i) => ({
            ...CATEGORIA_NOVA,
            codigo: `x${String(i)}`,
          })),
        ],
      }),
  ],
  [
    'código com 41 caracteres',
    () => corpoDe(original, { categorias: categoriasCom({ '1.01': { codigo: 'a'.repeat(41) } }) }),
  ],
  [
    'código com caractere inválido',
    () => corpoDe(original, { categorias: categoriasCom({ '1.01': { codigo: '1/01' } }) }),
  ],
  [
    'código começando por ponto',
    () => corpoDe(original, { linhas: linhasCom({ custos: { codigo: '.custos' } }) }),
  ],
  ['nome vazio', () => corpoDe(original, { categorias: categoriasCom({ '1.01': { nome: '   ' } }) })],
  [
    'nome com 101 caracteres',
    () => corpoDe(original, { linhas: linhasCom({ custos: { nome: 'n'.repeat(101) } }) }),
  ],
  ['ordem 0', () => corpoDe(original, { linhas: linhasCom({ custos: { ordem: 0 } }) })],
  ['ordem 1000', () => corpoDe(original, { linhas: linhasCom({ custos: { ordem: 1000 } }) })],
  [
    'sinal em linha subtotal',
    () => corpoDe(original, { linhas: linhasCom({ lucro_bruto: { sinal: 'positivo' } }) }),
  ],
  ['linha soma sem sinal', () => corpoDe(original, { linhas: linhasCom({ custos: { sinal: null } }) })],
  ['versao fora do formato', () => ({ ...corpoDe(original), versao: original.versao.toUpperCase() })],
  ['versao ausente', () => ({ linhas: original.linhas, categorias: original.categorias })],
];

describe('/plataforma/modelo-plano-de-contas · formato (400 validacao) (S3.2)', () => {
  it.each(LIMITES)('%s → 400 validacao, nada muda', async (_caso, montar) => {
    const resposta = await trocar(montar());
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect((await ler()).versao).toBe(original.versao);
  });
});

const Problemas = z.object({
  problemas: z.array(z.object({ regra: z.string(), codigo: z.string().nullable() })),
});

/** Sintéticas patrimoniais `d0` (raiz) … `d<n-1>` (a `n-1` níveis da raiz). */
function cadeiaPatrimonial(total: number): Categoria[] {
  return Array.from({ length: total }, (_, nivel) => ({
    ...CATEGORIA_NOVA,
    codigo: `d${String(nivel)}`,
    paiCodigo: nivel === 0 ? null : `d${String(nivel - 1)}`,
    analitica: false,
  }));
}

type Mudanca = () => Partial<Omit<Modelo, 'versao'>>;

/** Cada regra entre itens (D44) pela API; `linha_dre_obrigatoria` está no smoke. */
const REGRAS: readonly (readonly [string, string | null, Mudanca])[] = [
  [
    'codigo_repetido',
    '1.01',
    () => ({ categorias: [...original.categorias, { ...CATEGORIA_NOVA, codigo: '1.01' }] }),
  ],
  ['ordem_repetida', 'deducoes', () => ({ linhas: linhasCom({ deducoes: { ordem: 10 } }) })],
  ['pai_inexistente', '1.01', () => ({ categorias: categoriasCom({ '1.01': { paiCodigo: '9.99' } }) })],
  ['pai_analitico', '1.02', () => ({ categorias: categoriasCom({ '1.02': { paiCodigo: '1.01' } }) })],
  [
    'natureza_diferente_do_pai',
    '1.01',
    () => ({ categorias: categoriasCom({ '1.01': { paiCodigo: '2' } }) }),
  ],
  ['ciclo', '1', () => ({ categorias: categoriasCom({ '1': { paiCodigo: '1' } }) })],
  [
    'linha_inexistente',
    '1.01',
    () => ({ categorias: categoriasCom({ '1.01': { linhaDreCodigo: 'nao_existe' } }) }),
  ],
  [
    'linha_nao_soma',
    '1.01',
    () => ({ categorias: categoriasCom({ '1.01': { linhaDreCodigo: 'receita_liquida' } }) }),
  ],
  [
    'linha_dre_proibida',
    '1',
    () => ({ categorias: categoriasCom({ '1': { linhaDreCodigo: 'receita_bruta' } }) }),
  ],
  [
    'funcao_repetida',
    '5.01.04',
    () => ({ categorias: categoriasCom({ '5.01.04': { funcao: 'juros_recebidos' } }) }),
  ],
  [
    'funcao_em_sintetica',
    '5.01',
    () => ({
      categorias: categoriasCom({ '5.01.01': { funcao: null }, '5.01': { funcao: 'juros_recebidos' } }),
    }),
  ],
  [
    'funcao_natureza_incompativel',
    '1.01',
    () => ({
      categorias: categoriasCom({ '5.01.01': { funcao: null }, '1.01': { funcao: 'juros_recebidos' } }),
    }),
  ],
  [
    'funcao_ausente',
    'taxa_provedor',
    () => ({
      categorias: original.categorias.map((c) => (c.funcao === 'taxa_provedor' ? { ...c, funcao: null } : c)),
    }),
  ],
  [
    'linha_soma_ausente',
    null,
    () => ({
      linhas: original.linhas.map((l) => ({ ...l, tipo: 'subtotal' as const, sinal: null })),
      categorias: original.categorias.map((c) => ({ ...c, linhaDreCodigo: null })),
    }),
  ],
  [
    'profundidade_excedida',
    `d${String(PROFUNDIDADE_MAXIMA_RECUSADA)}`,
    () => ({ categorias: [...original.categorias, ...cadeiaPatrimonial(PROFUNDIDADE_MAXIMA_RECUSADA + 1)] }),
  ],
];

describe('/plataforma/modelo-plano-de-contas · regras entre itens (422 modelo_invalido) (S3.2, D44)', () => {
  it.each(REGRAS)('%s (em %s) → 422 com a regra, sem gravar nem auditar', async (regra, codigo, mudar) => {
    const antes = await totalDeAuditorias();
    const resposta = await trocar(corpoDe(original, mudar()));
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(422);
    const erro = erroDe(resposta);
    expect(erro.codigo).toBe('modelo_invalido');
    const { problemas } = Problemas.parse(erro.detalhes);
    expect(problemas).toContainEqual({ regra, codigo });
    expect((await ler()).versao).toBe(original.versao);
    expect(await totalDeAuditorias()).toBe(antes);
  });
});

describe('/plataforma/modelo-plano-de-contas · troca (S3.2)', () => {
  it('dois PUTs simultâneos com a mesma versao e conteúdos diferentes → um 200 e um 409, nunca 500', async () => {
    const nomes = ['Corrida A', 'Corrida B'];
    const respostas = await Promise.all(
      nomes.map(async (nome) =>
        trocar(corpoDe(original, { categorias: categoriasCom({ '1.01': { nome } }) })),
      ),
    );

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    const vencedora = respostas.find((r) => r.status === 200);
    const perdedora = respostas.find((r) => r.status === 409);
    const gravado = ModeloResposta.parse(vencedora?.body).dados;
    expect(perdedora === undefined ? undefined : erroDe(perdedora)).toMatchObject({
      codigo: 'estado_alterado',
      detalhes: { versao: gravado.versao },
    });
    expect(await ler()).toEqual(gravado);
  });

  it('após a troca: versao nova no GET e auditoria com antes e depois com o conteúdo inteiro (RN-18), sem [redigido]', async () => {
    const antes = await totalDeAuditorias();
    const categorias = categoriasCom({ '4.02.01': { nome: 'Aluguel, condomínio e IPTU' } });
    const linhas = linhasCom({ custos: { nome: '(−) Custos' } });
    const resposta = await trocar(corpoDe(original, { linhas, categorias }));
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    const trocado = ModeloResposta.parse(resposta.body).dados;

    const lido = await ler();
    expect(lido.versao).toBe(trocado.versao);
    expect(lido.versao).not.toBe(original.versao);

    const auditorias = await auditoriasDo(adminId, ACAO);
    expect(auditorias).toHaveLength(antes + 1);
    const auditoria = auditorias.at(-1);
    expect(auditoria).toMatchObject({
      organizacaoId: null,
      entidadeTipo: 'modelo_plano_de_contas',
      entidadeId: null,
      antes: {
        versao: original.versao,
        totalLinhas: 12,
        totalCategorias: 82,
        linhas: original.linhas,
        categorias: original.categorias,
      },
      depois: {
        versao: trocado.versao,
        totalLinhas: 12,
        totalCategorias: 82,
        linhas: trocado.linhas,
        categorias: trocado.categorias,
      },
    });
    expect(JSON.stringify(auditoria)).not.toContain('[redigido]');
  });

  it('só reordenando linhas e categorias no corpo (mesmo conteúdo) → 200 com o atual, sem auditar', async () => {
    const antes = await totalDeAuditorias();
    const corpo = corpoDe(original, {
      linhas: [...original.linhas].reverse(),
      categorias: [...original.categorias].reverse(),
    });
    const resposta = await trocar(corpo);
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    expect(ModeloResposta.parse(resposta.body).dados).toEqual(original);
    expect(await totalDeAuditorias()).toBe(antes);
  });
});
