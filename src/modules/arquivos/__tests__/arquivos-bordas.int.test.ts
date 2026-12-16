// S2.7 · /arquivos (docs/04 P09, D40), bordas: corrida na confirmação, idempotência (conflito e
// replay de erro), matriz categoria × permissão que não serve, chave do objeto sem o nome do
// cliente, validação do pedido e o RLS/somente leitura no repository. O caminho feliz e os casos
// base estão em `arquivos.int.test.ts`.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { PermissaoDaEmpresa } from '../../../domain/permissoes/catalogo.js';
import { ArmazenamentoEmMemoria } from '../../../infra/armazenamento/__tests__/armazenamento-em-memoria.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  assinar,
  banco,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  trocar,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import type { OpcoesVinculo } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { ArquivosRepository } from '../repositories/arquivos.repository.js';
import {
  appCom,
  ArquivoResposta,
  arquivoGravado,
  cenario,
  type Cenario,
  confirmar,
  encerrarApps,
  EnvioResposta,
  lerUrl,
  linhaDo,
  pedirEnvio,
  ROTA,
} from './cenario-de-arquivos.js';

afterAll(async () => {
  await encerrarApps();
  await encerrarTudo();
});

const MB = 1_048_576;
const PDF = { categoria: 'anexo_titulo', mime: 'application/pdf', tamanhoBytes: 2048 } as const;
const repositorio = new ArquivosRepository();

let armazenamento: ArmazenamentoEmMemoria;
let app: Express;

beforeEach(() => {
  armazenamento = new ArmazenamentoEmMemoria();
  app = appCom(armazenamento);
});

/** Operador pede o envio de um PDF; devolve o id, a chave do storage e o cenário. */
async function enviado(): Promise<{ id: string; chave: string; c: Cenario }> {
  const c = await cenario(app, { papel: 'operador' });
  const resposta = await pedirEnvio(app, c.sessao, PDF);
  expect(resposta.status).toBe(201);
  const { arquivo } = EnvioResposta.parse(resposta.body).dados;
  const linha = await linhaDo(arquivo.id);
  return { id: arquivo.id, chave: linha?.chaveStorage ?? '', c };
}

/** Enviado e já no storage como pedido (pronto para confirmar). */
async function noStorage(): Promise<{ id: string; chave: string; c: Cenario }> {
  const pronto = await enviado();
  armazenamento.simularEnvio(pronto.chave, { mime: PDF.mime, tamanhoBytes: PDF.tamanhoBytes });
  return pronto;
}

/** Usuário novo com o vínculo dado numa empresa existente, logado nela. */
async function naEmpresa(empresa: string, opcoes: OpcoesVinculo): Promise<Cenario> {
  const usuario = await criarUsuario();
  await vincular(empresa, usuario.id, opcoes);
  return { empresa, usuarioId: usuario.id, sessao: await entrar(app, usuario.email) };
}

/** Empresa com o módulo bancário (extratos) e um usuário com o vínculo dado. */
async function comBancario(opcoes: OpcoesVinculo): Promise<Cenario> {
  const empresa = await criarEmpresa();
  await assinar({ organizacaoId: empresa }, { modulos: ['bancario'] });
  return naEmpresa(empresa, opcoes);
}

describe('corrida: confirmações simultâneas do mesmo arquivo com chaves diferentes', () => {
  it.each([2, 5])(
    '%i pedidos ao mesmo tempo: todos 200 com o mesmo confirmadoEm, gravado uma vez, sem 500',
    async (quantos) => {
      const { id, c } = await noStorage();

      const respostas = await Promise.all(
        Array.from({ length: quantos }, async () => confirmar(app, { sessao: c.sessao, id })),
      );

      expect(respostas.map((r) => r.status)).toEqual(Array.from({ length: quantos }, () => 200));
      const instantes = new Set(respostas.map((r) => ArquivoResposta.parse(r.body).dados.confirmadoEm));
      expect(instantes.size).toBe(1);
      const gravado = (await linhaDo(id))?.confirmadoEm?.toISOString();
      expect(gravado).toBeDefined();
      expect([...instantes]).toEqual([gravado]);
    },
  );
});

describe('idempotência do POST /arquivos/:id/confirmar', () => {
  it('mesma Idempotency-Key com corpo diferente: 409 idempotencia_conflito', async () => {
    const { id, c } = await noStorage();
    const chave = novaChave('arq');
    const primeira = await confirmar(app, { sessao: c.sessao, id, chave });

    const outroCorpo = await request(app)
      .post(`${ROTA}/${id}/confirmar`)
      .set('Cookie', `sid=${c.sessao.sid}`)
      .set('X-CSRF-Token', c.sessao.csrf)
      .set('Idempotency-Key', chave)
      .send({ sha256: 'abc' });

    expect(primeira.status).toBe(200);
    expect(outroCorpo.status).toBe(409);
    expect(erroDe(outroCorpo).codigo).toBe('idempotencia_conflito');
  });

  it('mesma Idempotency-Key em outro arquivo (outra rota): 409 e o outro segue pendente', async () => {
    const { id, c } = await noStorage();
    const segundo = EnvioResposta.parse((await pedirEnvio(app, c.sessao, PDF)).body).dados.arquivo.id;
    const chave = novaChave('arq');
    await confirmar(app, { sessao: c.sessao, id, chave });

    const outraRota = await confirmar(app, { sessao: c.sessao, id: segundo, chave });

    expect(outraRota.status).toBe(409);
    expect(erroDe(outraRota).codigo).toBe('idempotencia_conflito');
    expect((await linhaDo(segundo))?.confirmadoEm).toBeNull();
  });

  it('replay depois de 422 arquivo_nao_enviado repete o 422; chave nova depois do upload: 200', async () => {
    const { id, chave: chaveStorage, c } = await enviado();
    const chave = novaChave('arq');
    const antes = await confirmar(app, { sessao: c.sessao, id, chave });
    armazenamento.simularEnvio(chaveStorage, { mime: PDF.mime, tamanhoBytes: PDF.tamanhoBytes });

    const replay = await confirmar(app, { sessao: c.sessao, id, chave });
    const nova = await confirmar(app, { sessao: c.sessao, id });

    expect(antes.status).toBe(422);
    expect(erroDe(antes).codigo).toBe('arquivo_nao_enviado');
    expect(replay.status).toBe(422);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(antes.body);
    expect(nova.status).toBe(200);
    expect(ArquivoResposta.parse(nova.body).dados.confirmado).toBe(true);
  });
});

/**
 * Cada categoria com uma permissão vizinha que NÃO serve para enviar (papel leitura + o extra).
 * `bancario`: a empresa assina o módulo, para a permissão do extra valer de fato.
 */
interface SemPermissaoDeEnvio {
  readonly categoria: string;
  readonly mime: string;
  readonly extra: PermissaoDaEmpresa;
  readonly bancario: boolean;
}

const ENVIO_SEM_A_PERMISSAO_CERTA: readonly SemPermissaoDeEnvio[] = [
  { categoria: 'anexo_titulo', mime: 'application/pdf', extra: 'baixas.registrar', bancario: false },
  { categoria: 'nota_fiscal', mime: 'application/xml', extra: 'baixas.registrar', bancario: false },
  { categoria: 'anexo_baixa', mime: 'application/pdf', extra: 'titulos.criar', bancario: false },
  { categoria: 'extrato', mime: 'application/x-ofx', extra: 'conciliacao.operar', bancario: true },
  { categoria: 'outro', mime: 'application/pdf', extra: 'cadastros.gerenciar', bancario: false },
];

async function semPermissaoDeEnvio(extra: PermissaoDaEmpresa, bancario: boolean): Promise<Cenario> {
  const opcoes: OpcoesVinculo = { papel: 'leitura', extras: [extra] };
  return bancario ? comBancario(opcoes) : cenario(app, opcoes);
}

describe('política: categoria × permissão que não serve', () => {
  it.each(ENVIO_SEM_A_PERMISSAO_CERTA)(
    'pedir envio de $categoria ($mime) só com $extra: 403 sem_permissao, nada no storage',
    async ({ categoria, mime, extra, bancario }) => {
      const { sessao } = await semPermissaoDeEnvio(extra, bancario);

      const resposta = await pedirEnvio(app, sessao, { categoria, mime, tamanhoBytes: 100 });

      expect(resposta.status).toBe(403);
      expect(erroDe(resposta).codigo).toBe('sem_permissao');
      expect(armazenamento.pedidos).toHaveLength(0);
    },
  );

  it.each(ENVIO_SEM_A_PERMISSAO_CERTA)(
    'confirmar $categoria só com $extra: 403 sem_permissao e segue pendente',
    async ({ categoria, extra, bancario }) => {
      const c = await semPermissaoDeEnvio(extra, bancario);
      const id = novoUuidV7();
      await arquivoGravado({ id, organizacaoId: c.empresa, categoria, confirmado: false });

      const resposta = await confirmar(app, { sessao: c.sessao, id });

      expect(resposta.status).toBe(403);
      expect(erroDe(resposta).codigo).toBe('sem_permissao');
      expect((await linhaDo(id))?.confirmadoEm).toBeNull();
    },
  );

  const LEITURA_SEM_A_PERMISSAO_CERTA: readonly [string, OpcoesVinculo, boolean][] = [
    ['anexo_titulo', { papel: 'leitura', negadas: ['titulos.ver'] }, false],
    ['nota_fiscal', { papel: 'leitura', negadas: ['titulos.ver'] }, false],
    ['anexo_baixa', { papel: 'leitura', negadas: ['titulos.ver'], extras: ['baixas.registrar'] }, false],
    ['extrato', { papel: 'leitura', extras: ['bancario.movimentar'] }, true],
    ['outro', { papel: 'leitura', negadas: ['cadastros.ver'] }, false],
  ];

  it.each(LEITURA_SEM_A_PERMISSAO_CERTA)(
    'URL de leitura de %s sem a permissão de leitura da categoria: 403',
    async (categoria, opcoes, bancario) => {
      const c = bancario ? await comBancario(opcoes) : await cenario(app, opcoes);
      const id = novoUuidV7();
      await arquivoGravado({ id, organizacaoId: c.empresa, categoria, confirmado: true });

      const resposta = await lerUrl(app, c.sessao, id);

      expect(resposta.status).toBe(403);
      expect(erroDe(resposta).codigo).toBe('sem_permissao');
    },
  );

  it('confirmar exportacao inserida direto no banco: 403, mesmo para o admin, e segue pendente', async () => {
    const { sessao, empresa } = await cenario(app, { papel: 'admin_empresa' });
    const id = novoUuidV7();
    await arquivoGravado({ id, organizacaoId: empresa, categoria: 'exportacao', confirmado: false });

    const resposta = await confirmar(app, { sessao, id });

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_permissao');
    expect((await linhaDo(id))?.confirmadoEm).toBeNull();
  });

  it('admin das duas empresas, com A ativa: arquivo da B é 404 em confirmar e em url', async () => {
    const [a, b] = await Promise.all([criarEmpresa(), criarEmpresa()]);
    const usuario = await criarUsuario();
    await vincular(a, usuario.id, { papel: 'admin_empresa' });
    await vincular(b, usuario.id, { papel: 'admin_empresa' });
    const sessao = await entrar(app, usuario.email);
    expect((await trocar(app, sessao, a)).status).toBe(200);
    const [pendente, confirmado] = [novoUuidV7(), novoUuidV7()];
    await arquivoGravado({ id: pendente, organizacaoId: b, categoria: 'outro', confirmado: false });
    await arquivoGravado({ id: confirmado, organizacaoId: b, categoria: 'outro', confirmado: true });

    const naConfirmacao = await confirmar(app, { sessao, id: pendente });
    const naLeitura = await lerUrl(app, sessao, confirmado);

    expect(naConfirmacao.status).toBe(404);
    expect(erroDe(naConfirmacao).codigo).toBe('nao_encontrado');
    expect((await linhaDo(pendente))?.confirmadoEm).toBeNull();
    expect(naLeitura.status).toBe(404);
    expect(erroDe(naLeitura).codigo).toBe('nao_encontrado');
  });
});

describe('chave do objeto no storage', () => {
  it.each([
    ['../../x.html', 'application/pdf', 'pdf'],
    ['../../x.html', 'image/png', 'png'],
    ['..\\..\\evil.exe', 'application/xml', 'xml'],
    ['/etc/passwd', 'image/webp', 'webp'],
  ])('nome %j com %s: sem o nome nem "..", extensão .%s do mime', async (nome, mime, extensao) => {
    const { sessao, empresa } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await pedirEnvio(app, sessao, { ...PDF, mime, nome });

    expect(resposta.status).toBe(201);
    const { arquivo } = EnvioResposta.parse(resposta.body).dados;
    const chave = (await linhaDo(arquivo.id))?.chaveStorage ?? '';
    expect(chave).toMatch(
      new RegExp(`^org/${empresa}/anexo_titulo/\\d{4}/\\d{2}/${arquivo.id}\\.${extensao}$`),
    );
    expect(chave).not.toContain('..');
    expect(chave).not.toMatch(/html|evil|passwd|\\/);
    expect(armazenamento.pedidos.map((p) => p.chave)).toEqual([chave]);
  });
});

describe('validação do pedido de envio', () => {
  it.each([
    ['tamanho negativo', { ...PDF, tamanhoBytes: -1 }],
    ['tamanho como string', { ...PDF, tamanhoBytes: '2048' }],
    ['tamanho nulo', { ...PDF, tamanhoBytes: null }],
    ['tamanho ausente', { categoria: PDF.categoria, mime: PDF.mime }],
    ['tamanho muito acima do teto', { ...PDF, tamanhoBytes: Number.MAX_SAFE_INTEGER }],
    ['mime com parâmetros', { ...PDF, categoria: 'extrato', mime: 'text/csv; charset=utf-8' }],
    ['mime em maiúsculas', { ...PDF, mime: 'APPLICATION/PDF' }],
    ['nome vazio', { ...PDF, nome: '   ' }],
    ['nome acima de 255', { ...PDF, nome: 'a'.repeat(256) }],
  ])('400 validacao: %s (nada no storage)', async (_caso, corpo) => {
    const { sessao } = await comBancario({ papel: 'admin_empresa' });

    const resposta = await pedirEnvio(app, sessao, corpo);

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(armazenamento.pedidos).toHaveLength(0);
  });

  it('exatamente 10 MB é aceito (o teto absoluto é inclusivo)', async () => {
    const { sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await pedirEnvio(app, sessao, { ...PDF, tamanhoBytes: 10 * MB });

    expect(resposta.status).toBe(201);
  });
});

describe('banco: RLS e somente leitura no ArquivosRepository', () => {
  it('em comTenant da A, o repository não lê nem confirma o arquivo da B (mesmo com o org da B)', async () => {
    const a = await cenario(app, { papel: 'admin_empresa' });
    const b = await criarEmpresa();
    const id = novoUuidV7();
    await arquivoGravado({ id, organizacaoId: b, categoria: 'outro', confirmado: false });
    const ator = { organizacaoId: a.empresa, usuarioId: a.usuarioId };

    const lido = await banco.comTenant(ator, async (tx) => repositorio.obter(tx, { id, organizacaoId: b }));
    const confirmou = await banco.comTenant(ator, async (tx) =>
      repositorio.confirmar(tx, { id, organizacaoId: b }),
    );

    expect(lido).toBeNull();
    expect(confirmou).toBe(false);
    expect((await linhaDo(id))?.confirmadoEm).toBeNull();
  });

  it('somente leitura: lê, mas não cria nem confirma (RLS recusa) e o arquivo segue pendente', async () => {
    const c = await cenario(app, { papel: 'admin_empresa' });
    const id = novoUuidV7();
    await arquivoGravado({ id, organizacaoId: c.empresa, categoria: 'outro', confirmado: false });
    const contexto = {
      organizacaoId: c.empresa,
      usuarioId: c.usuarioId,
      sistema: false,
      somenteLeitura: true,
    };
    const alvo = { id, organizacaoId: c.empresa };
    const novo = {
      id: novoUuidV7(),
      organizacaoId: c.empresa,
      chaveStorage: `org/${c.empresa}/outro/2026/12/${novoUuidV7()}.pdf`,
      mime: 'application/pdf',
      tamanhoBytes: 10,
      categoria: 'outro',
      enviadoPor: c.usuarioId,
    };

    const lido = await banco.comContexto(contexto, async (tx) => repositorio.obter(tx, alvo));
    const criar = banco.comContexto(contexto, async (tx) => repositorio.criar(tx, novo));
    const confirmarEmLeitura = banco.comContexto(contexto, async (tx) => repositorio.confirmar(tx, alvo));

    expect(lido?.id).toBe(id);
    await expect(criar).rejects.toThrow(/row-level security/i);
    await expect(confirmarEmLeitura).rejects.toThrow(/row-level security/i);
    expect((await linhaDo(id))?.confirmadoEm).toBeNull();
    expect(await linhaDo(novo.id)).toBeNull();
  });
});

describe('limite do pedido de envio (30 por minuto por usuário)', () => {
  const POR_MINUTO = 30;

  it('o 31º pedido do mesmo usuário: 429 limite_excedido sem gravar; outro usuário segue passando', async () => {
    const c = await cenario(app, { papel: 'operador' });
    const outro = await naEmpresa(c.empresa, { papel: 'operador' });

    const dentro = await Array.from({ length: POR_MINUTO }).reduce<Promise<number[]>>(
      async (anteriores) => [...(await anteriores), (await pedirEnvio(app, c.sessao, PDF)).status],
      Promise.resolve([]),
    );
    const excedente = await pedirEnvio(app, c.sessao, PDF);
    const doOutro = await pedirEnvio(app, outro.sessao, PDF);

    expect(dentro.every((status) => status === 201)).toBe(true);
    expect(excedente.status).toBe(429);
    expect(erroDe(excedente).codigo).toBe('limite_excedido');
    expect(armazenamento.pedidos).toHaveLength(POR_MINUTO + 1);
    expect(await contarDa(c.empresa)).toBe(POR_MINUTO + 1);
    expect(doOutro.status).toBe(201);
  });
});

async function contarDa(organizacaoId: string): Promise<number> {
  return banco.comSistema(async (tx) => tx.arquivo.count({ where: { organizacaoId } }));
}
