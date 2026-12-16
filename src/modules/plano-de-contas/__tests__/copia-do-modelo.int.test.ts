// S3.3 · cópia do modelo do plano de contas e da DRE para a empresa (docs/04 P10, D44), no Postgres
// real: criar pela plataforma e aprovar copiam na mesma transação; pendente não tem plano; a cópia
// é idempotente; editar o plano da empresa não toca o modelo nem as outras empresas (critérios
// "Núcleo" de 01 §9); RLS entre empresas; auditoria; modelo vazio (422, nada criado); corrida
// entre a troca do modelo e a criação da empresa.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  comoApp,
  dono,
  encerrarPools,
  inserirLinha,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  auditoriasDo,
  banco,
  criarEmpresa,
  encerrarTudo,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { emailNovo } from '../../equipe/__tests__/cenario-de-equipe.js';
import { OrganizacaoDaPlataformaSchema } from '../../plataforma/openapi/plataforma-empresas.respostas.js';
import {
  criarAdmin,
  encerrarDono,
  entrarComoAdmin,
} from '../../plataforma/__tests__/cenario-de-plataforma.js';
import { ModeloSchema } from '../openapi/modelo-da-plataforma.respostas.js';

const ROTA_EMPRESAS = '/api/v1/plataforma/organizacoes';
const ROTA_MODELO = '/api/v1/plataforma/modelo-plano-de-contas';
const ACAO = 'plano_de_contas.copiado';
const ModeloResposta = z.object({ dados: ModeloSchema.strict() }).strict();
const OrganizacaoResposta = z.object({ dados: OrganizacaoDaPlataformaSchema.strict() }).strict();
type Modelo = z.infer<typeof ModeloSchema>;
type Conteudo = Pick<Modelo, 'linhas' | 'categorias'>;

/** O plano lido da empresa: no formato do modelo, com textos livres onde o modelo tem enum. */
interface PlanoLido {
  readonly linhas: readonly object[];
  readonly categorias: readonly {
    readonly codigo: string;
    readonly nome: string;
    readonly funcao: string | null;
  }[];
  readonly ids: Set<string>;
}

const PESOS_DV1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_DV2 = [6, ...PESOS_DV1];

let app: Express;
let admin: SessaoWeb;
let adminId: string;
let original: Modelo;

function digito(base: string, pesos: readonly number[]): string {
  const soma = base.split('').reduce((total, caractere, i) => total + Number(caractere) * (pesos[i] ?? 0), 0);
  const resto = soma % 11;
  return String(resto < 2 ? 0 : 11 - resto);
}

function cnpjNovo(): string {
  const base = Array.from({ length: 12 }, () => String(Math.floor(Math.random() * 10))).join('');
  const comDv1 = base + digito(base, PESOS_DV1);
  return comDv1 + digito(comDv1, PESOS_DV2);
}

function postar(caminho: string): request.Test {
  return request(app)
    .post(`${ROTA_EMPRESAS}${caminho}`)
    .set('Cookie', `sid=${admin.sid}`)
    .set('X-CSRF-Token', admin.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`);
}

async function criarPelaPlataforma(documento = cnpjNovo()): Promise<Response> {
  return postar('').send({
    razaoSocial: 'Empresa da Cópia Ltda',
    nomeFantasia: `Cópia ${novoUuidV7().slice(-6)}`,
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

async function trocarModelo(corpo: object): Promise<Response> {
  return request(app)
    .put(ROTA_MODELO)
    .set('Cookie', `sid=${admin.sid}`)
    .set('X-CSRF-Token', admin.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`)
    .send(corpo);
}

/** Devolve o modelo ao original (o modelo é global: os outros arquivos contam com ele). */
async function restaurarModelo(): Promise<void> {
  const atual = await lerModelo();
  if (atual.versao === original.versao) return;
  const resposta = await trocarModelo({
    versao: atual.versao,
    linhas: original.linhas,
    categorias: original.categorias,
  });
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
}

function conteudo(modelo: Modelo): Conteudo {
  return { linhas: modelo.linhas, categorias: modelo.categorias };
}

/** O plano da empresa no formato do modelo (pai e linha da DRE pelo código), mais os ids. */
async function planoDa(organizacaoId: string): Promise<PlanoLido> {
  return banco.comSistema(async (tx) => {
    const linhas = await tx.linhaDre.findMany({
      where: { organizacaoId },
      select: { id: true, codigo: true, nome: true, ordem: true, tipo: true, sinal: true },
      orderBy: { ordem: 'asc' },
    });
    const categorias = await tx.categoria.findMany({
      where: { organizacaoId },
      select: {
        id: true,
        codigo: true,
        nome: true,
        natureza: true,
        analitica: true,
        funcao: true,
        organizacaoId: true,
        pai: { select: { codigo: true, organizacaoId: true } },
        linhaDre: { select: { codigo: true, organizacaoId: true } },
      },
    });
    const ordenadas = [...categorias].sort((a, b) => (a.codigo < b.codigo ? -1 : 1));
    return {
      linhas: linhas.map(({ id: _id, ...linha }) => linha),
      categorias: ordenadas.map((c) => ({
        codigo: c.codigo,
        nome: c.nome,
        paiCodigo: c.pai?.codigo ?? null,
        natureza: c.natureza,
        analitica: c.analitica,
        linhaDreCodigo: c.linhaDre?.codigo ?? null,
        funcao: c.funcao,
      })),
      ids: new Set([...linhas.map((l) => l.id), ...categorias.map((c) => c.id)]),
    };
  });
}

async function totaisDa(organizacaoId: string): Promise<{ linhas: number; categorias: number }> {
  return banco.comSistema(async (tx) => ({
    linhas: await tx.linhaDre.count({ where: { organizacaoId } }),
    categorias: await tx.categoria.count({ where: { organizacaoId } }),
  }));
}

async function statusDa(organizacaoId: string): Promise<{ status: string; versao: number }> {
  return banco.comSistema(async (tx) =>
    tx.organizacao.findUniqueOrThrow({
      where: { id: organizacaoId },
      select: { status: true, versao: true },
    }),
  );
}

async function auditoriasDaCopia(organizacaoId: string): Promise<unknown[]> {
  return (await auditoriasDo(adminId, ACAO)).filter((a) => a.entidadeId === organizacaoId);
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

describe('Cópia do modelo na criação da empresa (S3.3)', () => {
  it('Núcleo: empresa nova nasce com o plano de contas padrão e a estrutura da DRE copiados', async () => {
    const id = idDa(await criarPelaPlataforma());
    const plano = await planoDa(id);

    expect(plano.linhas).toHaveLength(12);
    expect(plano.categorias).toHaveLength(82);
    expect({ linhas: plano.linhas, categorias: plano.categorias }).toEqual(conteudo(original));
    expect(plano.categorias.filter((c) => c.funcao !== null)).toHaveLength(11);
  });

  it('pais e linhas da DRE apontam para os ids da própria empresa (nada aponta para o modelo)', async () => {
    const id = idDa(await criarPelaPlataforma());
    const linhasDeFora = await banco.comSistema(async (tx) =>
      tx.categoria.count({
        where: {
          organizacaoId: id,
          OR: [{ pai: { organizacaoId: { not: id } } }, { linhaDre: { organizacaoId: { not: id } } }],
        },
      }),
    );
    const { rows } = await dono.query<{ n: number }>(
      `select count(*)::int as n from categorias c
        where c.organizacao_id = $1
          and (c.pai_id in (select id from modelo_categorias) or c.linha_dre_id in (select id from modelo_linhas_dre))`,
      [id],
    );
    expect(linhasDeFora).toBe(0);
    expect(rows[0]?.n).toBe(0);
  });

  it('RN-18: audita plano_de_contas.copiado com a versão do modelo e os totais', async () => {
    const id = idDa(await criarPelaPlataforma());
    expect(await auditoriasDaCopia(id)).toEqual([
      expect.objectContaining({
        organizacaoId: id,
        entidadeTipo: 'plano_de_contas',
        antes: null,
        depois: { versaoDoModelo: original.versao, totalLinhas: 12, totalCategorias: 82 },
      }),
    ]);
  });

  it('pendente (autocadastro) não tem plano; aprovar copia o modelo e audita', async () => {
    const id = await criarEmpresa({ status: 'pendente' });
    expect(await totaisDa(id)).toEqual({ linhas: 0, categorias: 0 });

    const resposta = await postar(`/${id}/aprovar`).send({ versao: 1 });
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    const plano = await planoDa(id);
    expect({ linhas: plano.linhas, categorias: plano.categorias }).toEqual(conteudo(original));
    expect(await auditoriasDaCopia(id)).toHaveLength(1);
  });

  it('idempotente: aprovar empresa que já tem plano não copia de novo nem audita', async () => {
    const id = await criarEmpresa({ status: 'pendente' });
    await inserirLinha({ organizacaoId: id, ordem: 1 });

    const resposta = await postar(`/${id}/aprovar`).send({ versao: 1 });
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    expect(await totaisDa(id)).toEqual({ linhas: 1, categorias: 0 });
    expect(await auditoriasDaCopia(id)).toEqual([]);
  });

  it('suspender e reativar não copiam de novo', async () => {
    const id = idDa(await criarPelaPlataforma());
    const suspensa = await postar(`/${id}/suspender`).send({ versao: 1, justificativa: 'Teste da cópia' });
    expect(suspensa.status, JSON.stringify(suspensa.body)).toBe(200);
    const reativada = await postar(`/${id}/reativar`).send({ versao: 2 });
    expect(reativada.status, JSON.stringify(reativada.body)).toBe(200);
    expect(await totaisDa(id)).toEqual({ linhas: 12, categorias: 82 });
    expect(await auditoriasDaCopia(id)).toHaveLength(1);
  });

  it('Núcleo: editar o plano da empresa não altera o modelo nem as outras empresas', async () => {
    const a = idDa(await criarPelaPlataforma());
    const b = idDa(await criarPelaPlataforma());
    await comoApp({ organizacaoId: a }, async (conexao) => {
      const alteradas = await conexao.query(
        `update categorias set nome = 'Vendas da A', codigo = '1.01-A' where organizacao_id = $1 and codigo = '1.01'`,
        [a],
      );
      expect(alteradas.rowCount).toBe(1);
      const linhas = await conexao.query(
        `update linhas_dre set nome = 'Receita da A' where organizacao_id = $1 and ordem = (select min(ordem) from linhas_dre where organizacao_id = $1)`,
        [a],
      );
      expect(linhas.rowCount).toBe(1);
    });

    const planoA = await planoDa(a);
    expect(planoA.categorias.find((c) => c.codigo === '1.01-A')?.nome).toBe('Vendas da A');
    expect(await lerModelo()).toEqual(original);
    const planoB = await planoDa(b);
    expect({ linhas: planoB.linhas, categorias: planoB.categorias }).toEqual(conteudo(original));
  });

  it('RLS: a empresa A não vê o plano da B (e cada uma tem ids próprios)', async () => {
    const a = idDa(await criarPelaPlataforma());
    const b = idDa(await criarPelaPlataforma());
    const vistas = await comoApp({ organizacaoId: a }, async (conexao) => {
      const categorias = await conexao.query<{ organizacao_id: string }>(
        'select distinct organizacao_id from categorias',
      );
      const linhas = await conexao.query<{ organizacao_id: string }>(
        'select distinct organizacao_id from linhas_dre',
      );
      return [...categorias.rows, ...linhas.rows];
    });
    expect(new Set(vistas.map((r) => r.organizacao_id))).toEqual(new Set([a]));
    const idsA = (await planoDa(a)).ids;
    const idsB = (await planoDa(b)).ids;
    expect([...idsA].filter((id) => idsB.has(id))).toEqual([]);
  });

  it('a troca do modelo e a criação simultâneas: a empresa recebe o modelo inteiro antigo ou o novo, nunca misturado', async () => {
    const atual = await lerModelo();
    const ultima = atual.categorias.at(-1)?.codigo ?? '';
    const categorias = atual.categorias.map((c) =>
      c.codigo === '1.01' || c.codigo === ultima ? { ...c, nome: `${c.nome} (novo)` } : c,
    );
    const [troca, criacao] = await Promise.all([
      trocarModelo({ versao: atual.versao, linhas: atual.linhas, categorias }),
      criarPelaPlataforma(),
    ]);
    try {
      expect(troca.status, JSON.stringify(troca.body)).toBe(200);
      const plano = await planoDa(idDa(criacao));
      const nomes = plano.categorias
        .filter((c) => c.codigo === '1.01' || c.codigo === ultima)
        .map((c) => c.nome.endsWith('(novo)'));
      expect(nomes).toHaveLength(2);
      expect(new Set(nomes).size).toBe(1);
      expect(plano.categorias).toHaveLength(82);
    } finally {
      await restaurarModelo();
    }
  });
});

describe('Modelo vazio (S3.3)', () => {
  async function esvaziarModelo(): Promise<void> {
    await dono.query('delete from modelo_categorias');
    await dono.query('delete from modelo_linhas_dre');
  }

  it('criar: 422 modelo_plano_de_contas_vazio e a empresa não é criada', async () => {
    const documento = cnpjNovo();
    await esvaziarModelo();
    try {
      const resposta = await criarPelaPlataforma(documento);
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(422);
      expect(erroDe(resposta).codigo).toBe('modelo_plano_de_contas_vazio');
      const criadas = await banco.comSistema(async (tx) => tx.organizacao.count({ where: { documento } }));
      expect(criadas).toBe(0);
    } finally {
      await restaurarModelo();
    }
  });

  it('aprovar: 422 modelo_plano_de_contas_vazio e a empresa continua pendente, sem plano', async () => {
    const id = await criarEmpresa({ status: 'pendente' });
    await esvaziarModelo();
    try {
      const resposta = await postar(`/${id}/aprovar`).send({ versao: 1 });
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(422);
      expect(erroDe(resposta).codigo).toBe('modelo_plano_de_contas_vazio');
      expect(await statusDa(id)).toEqual({ status: 'pendente', versao: 1 });
      expect(await totaisDa(id)).toEqual({ linhas: 0, categorias: 0 });
    } finally {
      await restaurarModelo();
    }
  });
});
