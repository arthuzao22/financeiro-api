// S2.7 · /arquivos (docs/04 P09, D40): envio direto ao storage por URL pré-assinada, confirmação
// com HEAD no storage e URL de leitura de 5 min, com a permissão da categoria conferida no service.
// Armazenamento em memória (sem rede); o 503 sem token usa a composição real (`novaApp`).
import type { Express } from 'express';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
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
  novaApp,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import type { OpcoesVinculo } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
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
  UrlResposta,
} from './cenario-de-arquivos.js';

afterAll(async () => {
  await encerrarApps();
  await encerrarTudo();
});

const MB = 1_048_576;
const PDF = { categoria: 'anexo_titulo', mime: 'application/pdf', tamanhoBytes: 2048 } as const;
const DEZ_MINUTOS_MS = 600_000;
const CINCO_MINUTOS_MS = 300_000;
const FOLGA_MS = 5_000;
const ENVIOS_POR_MINUTO = 30;

let armazenamento: ArmazenamentoEmMemoria;
let app: Express;

beforeEach(() => {
  armazenamento = new ArmazenamentoEmMemoria();
  app = appCom(armazenamento);
});

function prazo(expiraEm: string, validadeMs: number): number {
  return Math.abs(new Date(expiraEm).getTime() - (Date.now() + validadeMs));
}

/** Pede o envio (operador: titulos.criar) e devolve o arquivo e a chave do storage. */
async function enviado(): Promise<{ id: string; chave: string; c: Cenario }> {
  const c = await cenario(app, { papel: 'operador' });
  const resposta = await pedirEnvio(app, c.sessao, PDF);
  expect(resposta.status).toBe(201);
  const { arquivo } = EnvioResposta.parse(resposta.body).dados;
  const linha = await linhaDo(arquivo.id);
  return { id: arquivo.id, chave: linha?.chaveStorage ?? '', c };
}

describe('POST /arquivos/envios', () => {
  it('operador pede envio de anexo_titulo: 201, URL PUT de 10 min com tipo e tamanho travados', async () => {
    const { sessao, empresa, usuarioId } = await cenario(app, { papel: 'operador' });

    const resposta = await pedirEnvio(app, sessao, { ...PDF, nome: 'boleto de março.pdf' });

    expect(resposta.status).toBe(201);
    const { arquivo, envio } = EnvioResposta.parse(resposta.body).dados;
    expect(arquivo).toMatchObject({ ...PDF, confirmado: false, confirmadoEm: null });
    expect(envio.metodo).toBe('PUT');
    expect(prazo(envio.expiraEm, DEZ_MINUTOS_MS)).toBeLessThan(FOLGA_MS);
    const linha = await linhaDo(arquivo.id);
    expect(linha).toMatchObject({ organizacaoId: empresa, enviadoPor: usuarioId, confirmadoEm: null });
    expect(linha?.chaveStorage).toMatch(
      new RegExp(`^org/${empresa}/anexo_titulo/\\d{4}/\\d{2}/${arquivo.id}\\.pdf$`),
    );
    expect(linha?.chaveStorage).not.toContain('boleto');
    expect(armazenamento.pedidos).toEqual([
      {
        chave: linha?.chaveStorage,
        mime: PDF.mime,
        tamanhoMaximoBytes: PDF.tamanhoBytes,
        validadeMs: DEZ_MINUTOS_MS,
      },
    ]);
  });

  it('sem a permissão de envio da categoria: 403 sem_permissao e nada gravado', async () => {
    const { sessao } = await cenario(app, { papel: 'leitura' });

    const resposta = await pedirEnvio(app, sessao, PDF);

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_permissao');
    expect(armazenamento.pedidos).toHaveLength(0);
  });

  it('nota_fiscal também aceita fiscal.registrar (extra sobre o papel leitura)', async () => {
    const empresa = await criarEmpresa();
    await assinar({ organizacaoId: empresa }, { modulos: ['fiscal'] });
    const { sessao } = await naEmpresa(empresa, { papel: 'leitura', extras: ['fiscal.registrar'] });

    const resposta = await pedirEnvio(app, sessao, {
      ...PDF,
      categoria: 'nota_fiscal',
      mime: 'application/xml',
    });

    expect(resposta.status).toBe(201);
  });

  it('tipo fora da regra da categoria: 422 arquivo_tipo_nao_aceito', async () => {
    const { sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await pedirEnvio(app, sessao, {
      ...PDF,
      categoria: 'anexo_baixa',
      mime: 'application/xml',
    });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('arquivo_tipo_nao_aceito');
  });

  it('extrato acima de 5 MB: 422 arquivo_grande_demais', async () => {
    const c = await cenario(app, { papel: 'admin_empresa' });
    await assinar({ organizacaoId: c.empresa }, { modulos: ['bancario'] });
    const extrato = { categoria: 'extrato', mime: 'application/x-ofx' } as const;

    const grande = await pedirEnvio(app, c.sessao, { ...extrato, tamanhoBytes: 5 * MB + 1 });
    const certo = await pedirEnvio(app, c.sessao, { ...extrato, tamanhoBytes: 5 * MB });

    expect(grande.status).toBe(422);
    expect(erroDe(grande).codigo).toBe('arquivo_grande_demais');
    expect(certo.status).toBe(201);
  });

  it('31º pedido no mesmo minuto pelo mesmo usuário: 429 limite_excedido; outro usuário segue', async () => {
    const { sessao } = await cenario(app, { papel: 'operador' });
    const outro = await cenario(app, { papel: 'operador' });

    for (let i = 0; i < ENVIOS_POR_MINUTO; i += 1) {
      expect((await pedirEnvio(app, sessao, PDF)).status).toBe(201);
    }
    const excedente = await pedirEnvio(app, sessao, PDF);

    expect(excedente.status).toBe(429);
    expect(erroDe(excedente).codigo).toBe('limite_excedido');
    expect((await pedirEnvio(app, outro.sessao, PDF)).status).toBe(201);
  });

  it('exportacao: 422 arquivo_origem_nao_permitida, mesmo para o admin', async () => {
    const { sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await pedirEnvio(app, sessao, { ...PDF, categoria: 'exportacao' });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('arquivo_origem_nao_permitida');
  });

  it.each([
    ['campo desconhecido', { ...PDF, organizacaoId: novoUuidV7() }],
    ['mime fora do catálogo', { ...PDF, mime: 'application/zip' }],
    ['tamanho zero', { ...PDF, tamanhoBytes: 0 }],
    ['tamanho fracionado', { ...PDF, tamanhoBytes: 1.5 }],
    ['acima do teto absoluto', { ...PDF, tamanhoBytes: 10 * MB + 1 }],
    ['categoria fora do CHECK', { ...PDF, categoria: 'documento_motoboy' }],
    ['text/xml (exibível inline: XSS)', { ...PDF, categoria: 'nota_fiscal', mime: 'text/xml' }],
  ])('400 validacao: %s', async (_caso, corpo) => {
    const { sessao } = await cenario(app, { papel: 'admin_empresa' });

    const resposta = await pedirEnvio(app, sessao, corpo);

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });
});

/** Usuário novo com o vínculo dado numa empresa existente, logado nela. */
async function naEmpresa(empresa: string, opcoes: OpcoesVinculo): Promise<Cenario> {
  const usuario = await criarUsuario();
  await vincular(empresa, usuario.id, opcoes);
  return { empresa, usuarioId: usuario.id, sessao: await entrar(app, usuario.email) };
}

describe('POST /arquivos/:id/confirmar', () => {
  it('objeto no storage como pedido: confirma (confirmado_em no banco) e repetir devolve o mesmo', async () => {
    const { id, chave, c } = await enviado();
    armazenamento.simularEnvio(chave, { mime: PDF.mime, tamanhoBytes: PDF.tamanhoBytes });

    const primeira = await confirmar(app, { sessao: c.sessao, id });
    const segunda = await confirmar(app, { sessao: c.sessao, id });

    expect(primeira.status).toBe(200);
    const dados = ArquivoResposta.parse(primeira.body).dados;
    expect(dados).toMatchObject({ id, confirmado: true });
    expect(dados.confirmadoEm).not.toBeNull();
    expect(segunda.status).toBe(200);
    expect(ArquivoResposta.parse(segunda.body).dados).toEqual(dados);
    expect((await linhaDo(id))?.confirmadoEm?.toISOString()).toBe(dados.confirmadoEm);
  });

  it('objeto ausente no storage: 422 arquivo_nao_enviado e segue pendente', async () => {
    const { id, c } = await enviado();

    const resposta = await confirmar(app, { sessao: c.sessao, id });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('arquivo_nao_enviado');
    expect((await linhaDo(id))?.confirmadoEm).toBeNull();
  });

  it.each([
    ['mime diferente', { mime: 'image/png', tamanhoBytes: PDF.tamanhoBytes }],
    ['tamanho diferente', { mime: PDF.mime, tamanhoBytes: PDF.tamanhoBytes - 1 }],
  ])('%s do declarado: remove o objeto e 422 arquivo_diferente_do_pedido', async (_caso, armazenado) => {
    const { id, chave, c } = await enviado();
    armazenamento.simularEnvio(chave, armazenado);

    const resposta = await confirmar(app, { sessao: c.sessao, id });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).codigo).toBe('arquivo_diferente_do_pedido');
    expect(armazenamento.existe(chave)).toBe(false);
    expect((await linhaDo(id))?.confirmadoEm).toBeNull();
  });

  it('sem a permissão de envio da categoria: 403 sem_permissao', async () => {
    const { id, chave, c } = await enviado();
    armazenamento.simularEnvio(chave, { mime: PDF.mime, tamanhoBytes: PDF.tamanhoBytes });
    const leitor = await naEmpresa(c.empresa, { papel: 'leitura' });

    const resposta = await confirmar(app, { sessao: leitor.sessao, id });

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_permissao');
    expect((await linhaDo(id))?.confirmadoEm).toBeNull();
  });

  it('replay da mesma Idempotency-Key devolve a resposta guardada', async () => {
    const { id, chave, c } = await enviado();
    armazenamento.simularEnvio(chave, { mime: PDF.mime, tamanhoBytes: PDF.tamanhoBytes });
    const idempotencia = novaChave('arq');

    const primeira = await confirmar(app, { sessao: c.sessao, id, chave: idempotencia });
    const replay = await confirmar(app, { sessao: c.sessao, id, chave: idempotencia });

    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(primeira.body);
  });

  it('id de arquivo de outra empresa: 404 e o arquivo de lá segue pendente', async () => {
    const { sessao } = await cenario(app, { papel: 'admin_empresa' });
    const id = novoUuidV7();
    await arquivoGravado({ id, organizacaoId: await criarEmpresa(), categoria: 'outro', confirmado: false });

    const resposta = await confirmar(app, { sessao, id });

    expect(resposta.status).toBe(404);
    expect(erroDe(resposta).codigo).toBe('nao_encontrado');
    expect((await linhaDo(id))?.confirmadoEm).toBeNull();
  });
});

describe('GET /arquivos/:id/url', () => {
  it('antes da confirmação: 422 arquivo_nao_confirmado; depois: URL de 5 min', async () => {
    const { id, chave, c } = await enviado();

    const antes = await lerUrl(app, c.sessao, id);
    armazenamento.simularEnvio(chave, { mime: PDF.mime, tamanhoBytes: PDF.tamanhoBytes });
    await confirmar(app, { sessao: c.sessao, id });
    const depois = await lerUrl(app, c.sessao, id);

    expect(antes.status).toBe(422);
    expect(erroDe(antes).codigo).toBe('arquivo_nao_confirmado');
    expect(depois.status).toBe(200);
    const url = UrlResposta.parse(depois.body).dados;
    expect(url.url).toContain(chave);
    expect(prazo(url.expiraEm, CINCO_MINUTOS_MS)).toBeLessThan(FOLGA_MS);
  });

  it('sem a permissão de leitura da categoria: 403 (extrato sem extratos.importar)', async () => {
    const { sessao, empresa } = await cenario(app, { papel: 'leitura' });
    const id = novoUuidV7();
    await arquivoGravado({ id, organizacaoId: empresa, categoria: 'extrato', confirmado: true });

    const resposta = await lerUrl(app, sessao, id);

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_permissao');
  });

  it('exportacao: fechada por esta rota (403), mesmo para o admin', async () => {
    const { sessao, empresa } = await cenario(app, { papel: 'admin_empresa' });
    const id = novoUuidV7();
    await arquivoGravado({ id, organizacaoId: empresa, categoria: 'exportacao', confirmado: true });

    const resposta = await lerUrl(app, sessao, id);

    expect(resposta.status).toBe(403);
  });

  it('id de arquivo de outra empresa: 404', async () => {
    const { sessao } = await cenario(app, { papel: 'admin_empresa' });
    const id = novoUuidV7();
    await arquivoGravado({ id, organizacaoId: await criarEmpresa(), categoria: 'outro', confirmado: true });

    const resposta = await lerUrl(app, sessao, id);

    expect(resposta.status).toBe(404);
    expect(erroDe(resposta).codigo).toBe('nao_encontrado');
  });
});

describe('sem BLOB_READ_WRITE_TOKEN (composição real)', () => {
  it('pedir envio: 503 armazenamento_nao_configurado e nada gravado', async () => {
    const real = novaApp();
    const { sessao, empresa } = await cenario(real, { papel: 'operador' });

    const resposta = await pedirEnvio(real, sessao, PDF);

    expect(resposta.status).toBe(503);
    expect(erroDe(resposta).codigo).toBe('armazenamento_nao_configurado');
    expect(await contarDa(empresa)).toBe(0);
  });
});

async function contarDa(organizacaoId: string): Promise<number> {
  return banco.comSistema(async (tx) => tx.arquivo.count({ where: { organizacaoId } }));
}
