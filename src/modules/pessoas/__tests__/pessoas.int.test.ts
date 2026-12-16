// S3.4 · /pessoas: caminho feliz de cada rota (criar, obter com e sem cadastros.gerenciar, alterar,
// desativar e ativar, listar) e o 409 de documento repetido. As bordas ficam com o QA.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  banco,
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario, criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { PessoaDetalhadaSchema, PessoaSchema } from '../openapi/pessoas.respostas.js';

afterAll(encerrarTudo);

const ROTA = '/api/v1/pessoas';

const PessoaResposta = z.object({ dados: PessoaSchema.strict() }).strict();
const DetalhadaResposta = z.object({ dados: PessoaDetalhadaSchema.strict() }).strict();
const ListaResposta = z
  .object({
    dados: z.array(PessoaSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();

const CPF = '529.982.247-25';
const CNPJ_ALFANUMERICO = '12.ABC.345/01DE-35';
const CONTA = { banco: '341', agencia: '1234', conta: '98765-4', tipoConta: 'corrente' };
const PIX = { tipoChavePix: 'email', chavePix: 'Financeiro@Fornecedor.com.br' };

function escrita(teste: request.Test, sessao: SessaoWeb, chave?: string): request.Test {
  return teste
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', chave ?? novaChave('pessoas'));
}

function leitura(teste: request.Test, sessao: SessaoWeb): request.Test {
  return teste.set('Cookie', `sid=${sessao.sid}`).set('X-CSRF-Token', sessao.csrf);
}

async function criar(app: Express, sessao: SessaoWeb, corpo: object): Promise<Response> {
  return escrita(request(app).post(ROTA), sessao).send(corpo);
}

async function obter(app: Express, sessao: SessaoWeb, id: string): Promise<Response> {
  return leitura(request(app).get(`${ROTA}/${id}`), sessao);
}

function pessoaDe(resposta: Response): z.infer<typeof PessoaSchema> {
  return PessoaResposta.parse(resposta.body).dados;
}

async function linhaDa(id: string): Promise<{ dados_bancarios_cifrados: string | null }> {
  const [linha] = await banco.comSistema(
    async (tx) => tx.$queryRaw<{ dados_bancarios_cifrados: string | null }[]>`
      SELECT dados_bancarios_cifrados FROM pessoas WHERE id = ${id}::uuid`,
  );
  if (linha === undefined) throw new Error('pessoa não gravada');
  return linha;
}

async function auditoriasDa(id: string): Promise<{ acao: string; antes: unknown; depois: unknown }[]> {
  return banco.comSistema(
    async (tx) => tx.$queryRaw<{ acao: string; antes: unknown; depois: unknown }[]>`
      SELECT acao, antes, depois FROM auditoria_logs
       WHERE entidade_tipo = 'pessoa' AND entidade_id = ${id}::uuid ORDER BY created_at, id`,
  );
}

describe('POST /pessoas', () => {
  it('PF com CPF, cliente e fornecedor, com conta e Pix: 201 sem os dados bancários, cifrados no banco', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const corpo = {
      tipoPessoa: 'pf',
      documento: CPF,
      nome: 'Maria Silva',
      ehCliente: true,
      ehFornecedor: true,
      dadosBancarios: { ...CONTA, ...PIX },
    };

    const resposta = await criar(app, sessao, corpo);

    expect(resposta.status).toBe(201);
    const pessoa = pessoaDe(resposta);
    expect(pessoa).toMatchObject({
      tipoPessoa: 'pf',
      documento: '52998224725',
      ehCliente: true,
      ehFornecedor: true,
      ativo: true,
      temDadosBancarios: true,
      versao: 1,
      acoesPermitidas: ['alterar', 'desativar'],
    });
    expect(JSON.stringify(resposta.body)).not.toContain('98765');
    const { dados_bancarios_cifrados: cifrado } = await linhaDa(pessoa.id);
    expect(cifrado).toMatch(/^v1:/);
    expect(cifrado).not.toContain('98765');
    const [auditoria] = await auditoriasDa(pessoa.id);
    expect(auditoria).toMatchObject({ acao: 'pessoa.criar', depois: { documento: '[redigido]', versao: 1 } });
    expect(JSON.stringify(auditoria)).not.toContain('98765');
  });

  it('PJ com CNPJ alfanumérico e sem documento', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const pj = await criar(app, sessao, {
      tipoPessoa: 'pj',
      documento: CNPJ_ALFANUMERICO,
      nome: 'Fornecedor Ltda',
      ehCliente: false,
      ehFornecedor: true,
    });
    expect(pj.status).toBe(201);
    expect(pessoaDe(pj)).toMatchObject({ documento: '12ABC34501DE35', temDadosBancarios: false });
    const semDocumento = await criar(app, sessao, {
      tipoPessoa: 'pf',
      nome: 'Avulso',
      ehCliente: true,
      ehFornecedor: false,
    });
    expect(semDocumento.status).toBe(201);
    expect(pessoaDe(semDocumento).documento).toBeNull();
  });

  it('documento repetido na empresa (ativa ou inativa) → 409 pessoa_documento_existente; em outra empresa → 201', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const corpo = { tipoPessoa: 'pf', documento: CPF, nome: 'Maria', ehCliente: true, ehFornecedor: false };
    const primeira = pessoaDe(await criar(app, sessao, corpo));
    expect((await criar(app, sessao, corpo)).status).toBe(409);
    const desativar = escrita(request(app).post(`${ROTA}/${primeira.id}/desativar`), sessao);
    expect((await desativar.send({ versao: 1 })).status).toBe(200);

    const repetida = await criar(app, sessao, { ...corpo, documento: '52998224725' });

    expect(repetida.status).toBe(409);
    expect(erroDe(repetida)).toMatchObject({ codigo: 'pessoa_documento_existente', detalhes: {} });
    const outra = await cenario(app, { nomeDaEmpresa: 'Outra' });
    expect((await criar(app, outra.sessao, corpo)).status).toBe(201);
  });
});

describe('GET /pessoas/:id', () => {
  it('com cadastros.gerenciar decifra os dados bancários; só com cadastros.ver vêm null', async () => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const corpo = {
      tipoPessoa: 'pf',
      nome: 'Maria',
      ehCliente: true,
      ehFornecedor: false,
      dadosBancarios: PIX,
    };
    const { id } = pessoaDe(await criar(app, sessao, corpo));

    const comGerenciar = DetalhadaResposta.parse((await obter(app, sessao, id)).body).dados;

    expect(comGerenciar.dadosBancarios).toEqual({
      banco: null,
      agencia: null,
      conta: null,
      tipoConta: null,
      tipoChavePix: 'email',
      chavePix: 'financeiro@fornecedor.com.br',
    });
    const leitor = await criarMembro(empresa, { papel: 'leitura' });
    const sessaoDoLeitor = await entrar(app, leitor.email);
    const soVer = DetalhadaResposta.parse((await obter(app, sessaoDoLeitor, id)).body).dados;
    expect(soVer).toMatchObject({ dadosBancarios: null, temDadosBancarios: true, acoesPermitidas: [] });
  });

  it('id de outra empresa → 404', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const outra = await cenario(app, { nomeDaEmpresa: 'Outra' });
    const corpo = { tipoPessoa: 'pf', nome: 'Maria', ehCliente: true, ehFornecedor: false };
    const { id } = pessoaDe(await criar(app, outra.sessao, corpo));
    const resposta = await obter(app, sessao, id);
    expect(resposta.status).toBe(404);
    expect(erroDe(resposta).codigo).toBe('nao_encontrado');
  });
});

describe('PATCH /pessoas/:id', () => {
  it('altera só o que veio, sobe a versao e audita só o que mudou; sem mudança não grava', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const corpo = {
      tipoPessoa: 'pf',
      nome: 'Maria',
      ehCliente: true,
      ehFornecedor: false,
      dadosBancarios: PIX,
    };
    const { id } = pessoaDe(await criar(app, sessao, corpo));
    const patch = async (dados: object): Promise<Response> =>
      escrita(request(app).patch(`${ROTA}/${id}`), sessao).send(dados);

    const alterada = await patch({ versao: 1, nome: 'Maria Souza', cidade: 'Campinas' });

    expect(alterada.status).toBe(200);
    expect(pessoaDe(alterada)).toMatchObject({ nome: 'Maria Souza', cidade: 'Campinas', versao: 2 });
    const mesmoConteudo = await patch({ versao: 2, nome: 'Maria Souza', dadosBancarios: PIX });
    expect(pessoaDe(mesmoConteudo).versao).toBe(2);
    expect((await patch({ versao: 1, nome: 'Velha' })).status).toBe(409);
    const auditorias = await auditoriasDa(id);
    expect(auditorias.map((linha) => linha.acao)).toEqual(['pessoa.criar', 'pessoa.alterar']);
    expect(auditorias[1]).toMatchObject({
      antes: { nome: 'Maria', cidade: null, versao: 1 },
      depois: { nome: 'Maria Souza', cidade: 'Campinas', versao: 2 },
    });
  });

  it('dadosBancarios null limpa e a auditoria registra só que mudaram', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const corpo = {
      tipoPessoa: 'pf',
      nome: 'Maria',
      ehCliente: true,
      ehFornecedor: false,
      dadosBancarios: CONTA,
    };
    const { id } = pessoaDe(await criar(app, sessao, corpo));

    const limpa = await escrita(request(app).patch(`${ROTA}/${id}`), sessao).send({
      versao: 1,
      dadosBancarios: null,
    });

    expect(pessoaDe(limpa)).toMatchObject({ temDadosBancarios: false, versao: 2 });
    expect((await linhaDa(id)).dados_bancarios_cifrados).toBeNull();
    const [, alteracao] = await auditoriasDa(id);
    expect(alteracao).toMatchObject({
      antes: { temDadosBancarios: true, versao: 1 },
      depois: { temDadosBancarios: false, dadosBancariosAlterados: true, versao: 2 },
    });
  });

  it('trocar para um documento de outra pessoa da empresa → 409 pessoa_documento_existente', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const base = { tipoPessoa: 'pf', nome: 'Maria', ehCliente: true, ehFornecedor: false };
    await criar(app, sessao, { ...base, documento: CPF });
    const { id } = pessoaDe(await criar(app, sessao, base));
    const resposta = await escrita(request(app).patch(`${ROTA}/${id}`), sessao).send({
      versao: 1,
      tipoPessoa: 'pf',
      documento: CPF,
    });
    expect(resposta.status).toBe(409);
    expect(erroDe(resposta).codigo).toBe('pessoa_documento_existente');
  });
});

describe('POST /pessoas/:id/desativar e /ativar', () => {
  it('ativa → inativa → ativa, versao +1 e auditoria em cada; repetir → 409 transicao_invalida', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const corpo = { tipoPessoa: 'pf', nome: 'Maria', ehCliente: true, ehFornecedor: false };
    const { id } = pessoaDe(await criar(app, sessao, corpo));
    const acao = async (nome: string, versao: number): Promise<Response> =>
      escrita(request(app).post(`${ROTA}/${id}/${nome}`), sessao).send({ versao });

    const desativada = await acao('desativar', 1);
    expect(pessoaDe(desativada)).toMatchObject({
      ativo: false,
      versao: 2,
      acoesPermitidas: ['alterar', 'ativar'],
    });
    const repetida = await acao('desativar', 2);
    expect(repetida.status).toBe(409);
    expect(erroDe(repetida)).toMatchObject({
      codigo: 'transicao_invalida',
      detalhes: { maquina: 'pessoa', acao: 'desativar', de: 'inativa' },
    });
    expect(pessoaDe(await acao('ativar', 2))).toMatchObject({ ativo: true, versao: 3 });
    const auditorias = await auditoriasDa(id);
    expect(auditorias.slice(1)).toMatchObject([
      { acao: 'pessoa.desativar', antes: { ativo: true, versao: 1 }, depois: { ativo: false, versao: 2 } },
      { acao: 'pessoa.ativar', antes: { ativo: false, versao: 2 }, depois: { ativo: true, versao: 3 } },
    ]);
  });
});

describe('GET /pessoas', () => {
  it('lista a empresa por cursor, com busca, papel e situação; nunca traz dados bancários', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const base = { ehCliente: true, ehFornecedor: false, dadosBancarios: PIX };
    await criar(app, sessao, { ...base, tipoPessoa: 'pf', documento: CPF, nome: 'Ana Cliente' });
    await criar(app, sessao, {
      tipoPessoa: 'pj',
      nome: 'Beta Ltda',
      nomeFantasia: 'Beta',
      ehCliente: false,
      ehFornecedor: true,
    });
    const listar = async (query: object): Promise<z.infer<typeof ListaResposta>> =>
      ListaResposta.parse((await leitura(request(app).get(ROTA).query(query), sessao)).body);

    const primeira = await listar({ limite: 1 });
    const segunda = await listar({ limite: 1, cursor: primeira.meta.proximoCursor });

    expect([...primeira.dados, ...segunda.dados].map((pessoa) => pessoa.nome)).toEqual([
      'Beta Ltda',
      'Ana Cliente',
    ]);
    expect((await listar({ busca: '529.982' })).dados.map((pessoa) => pessoa.nome)).toEqual(['Ana Cliente']);
    expect((await listar({ busca: 'beta' })).dados.map((pessoa) => pessoa.nome)).toEqual(['Beta Ltda']);
    expect((await listar({ papel: 'fornecedor' })).dados.map((pessoa) => pessoa.nome)).toEqual(['Beta Ltda']);
    expect((await listar({ ativo: 'false' })).dados).toEqual([]);
    expect(JSON.stringify(primeira)).not.toContain('financeiro@');
  });
});
