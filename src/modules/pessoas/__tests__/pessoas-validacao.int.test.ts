// S3.4 · /pessoas: cada 400 da entrada pela rota real (o validator de unidade cobre o formato; aqui
// se prova que a rota usa o validator certo, devolve `validacao` com o caminho e não grava nada).
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario, type CenarioDeEquipe } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  alterar,
  BASE,
  CNPJ_ALFANUMERICO,
  CPF,
  criada,
  criar,
  DetalhadaResposta,
  obter,
  leitura,
  linhaDa,
  pessoasDaEmpresa,
  ROTA,
} from './cenario-de-pessoas.js';

afterAll(encerrarTudo);

let app: Express;
let c: CenarioDeEquipe;

beforeAll(async () => {
  app = novaApp();
  c = await cenario(app, { nomeDaEmpresa: 'Validação de Pessoas' });
});

const CONTA = { banco: '341', agencia: '1234', conta: '98765-4', tipoConta: 'corrente' } as const;
const MUITO_LONGO = 'x'.repeat(151);

const Campos = z.array(z.object({ caminho: z.string(), mensagem: z.string() }));

function caminhosDe(resposta: Response): string[] {
  return Campos.parse(erroDe(resposta).detalhes.campos).map((campo) => campo.caminho);
}

describe('POST /pessoas → 400 validacao, sem gravar', () => {
  it.each([
    ['DV do CPF inválido', { ...BASE, documento: '529.982.247-24' }, 'documento'],
    ['PF com CNPJ', { ...BASE, documento: CNPJ_ALFANUMERICO }, 'documento'],
    ['PJ com CPF', { ...BASE, tipoPessoa: 'pj', documento: CPF }, 'documento'],
    ['nenhum papel (cliente e fornecedor false)', { ...BASE, ehCliente: false }, 'ehCliente'],
    ['sem ehFornecedor', { tipoPessoa: 'pf', nome: 'Maria', ehCliente: true }, 'ehFornecedor'],
    ['sem nome', { tipoPessoa: 'pf', ehCliente: true, ehFornecedor: false }, 'nome'],
    ['tipoPessoa fora da lista', { ...BASE, tipoPessoa: 'pe' }, 'tipoPessoa'],
    ['nome acima de 150', { ...BASE, nome: MUITO_LONGO }, 'nome'],
    ['nomeFantasia acima de 150', { ...BASE, nomeFantasia: MUITO_LONGO }, 'nomeFantasia'],
    ['logradouro acima de 150', { ...BASE, logradouro: MUITO_LONGO }, 'logradouro'],
    ['numero acima de 20', { ...BASE, numero: '1'.repeat(21) }, 'numero'],
    ['complemento acima de 100', { ...BASE, complemento: 'x'.repeat(101) }, 'complemento'],
    ['bairro acima de 100', { ...BASE, bairro: 'x'.repeat(101) }, 'bairro'],
    ['cidade acima de 100', { ...BASE, cidade: 'x'.repeat(101) }, 'cidade'],
    ['observacoes acima de 2000', { ...BASE, observacoes: 'x'.repeat(2001) }, 'observacoes'],
    ['campo extra', { ...BASE, apelido: 'Mari' }, ''],
    ['ativo no corpo', { ...BASE, ativo: false }, ''],
    [
      'conta incompleta (sem tipoConta)',
      { ...BASE, dadosBancarios: { ...CONTA, tipoConta: null } },
      'dadosBancarios.conta',
    ],
    ['conta incompleta (só banco)', { ...BASE, dadosBancarios: { banco: '341' } }, 'dadosBancarios.conta'],
    ['Pix sem o tipo', { ...BASE, dadosBancarios: { chavePix: 'a@b.com' } }, 'dadosBancarios.chavePix'],
    ['dadosBancarios vazio', { ...BASE, dadosBancarios: {} }, 'dadosBancarios'],
    [
      'campo extra nos dados bancários',
      { ...BASE, dadosBancarios: { ...CONTA, titular: 'Outro' } },
      'dadosBancarios',
    ],
    ['banco com 4 dígitos', { ...BASE, dadosBancarios: { ...CONTA, banco: '0341' } }, 'dadosBancarios.banco'],
    [
      'agência com letra',
      { ...BASE, dadosBancarios: { ...CONTA, agencia: '12A4' } },
      'dadosBancarios.agencia',
    ],
    [
      'chave Pix acima de 77',
      { ...BASE, dadosBancarios: { tipoChavePix: 'email', chavePix: `${'a'.repeat(70)}@exemplo.com` } },
      'dadosBancarios.chavePix',
    ],
  ])('%s', async (_caso, corpo, caminho) => {
    const antes = await pessoasDaEmpresa(c.empresa);

    const resposta = await criar(app, c.sessao, corpo);

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(caminhosDe(resposta)).toContain(caminho);
    expect(await pessoasDaEmpresa(c.empresa)).toBe(antes);
  });

  it.each([
    ['cpf', '529.982.247-24'],
    ['cnpj', '12.ABC.345/01DE-34'],
    ['email', 'financeiro-sem-arroba'],
    ['telefone', '(11) 99999-8888'],
    ['aleatoria', 'nao-e-um-uuid'],
  ])('chave Pix inválida do tipo %s → 400 em dadosBancarios.chavePix', async (tipo, chave) => {
    const corpo = { ...BASE, dadosBancarios: { tipoChavePix: tipo, chavePix: chave } };

    const resposta = await criar(app, c.sessao, corpo);

    expect(resposta.status).toBe(400);
    expect(caminhosDe(resposta)).toContain('dadosBancarios.chavePix');
  });

  it.each([
    ['cpf', '529.982.247-25', '52998224725'],
    ['cnpj', CNPJ_ALFANUMERICO, '12ABC34501DE35'],
    ['email', 'Financeiro@Exemplo.COM', 'financeiro@exemplo.com'],
    ['telefone', '+55 (11) 99999-8888', '+5511999998888'],
    ['aleatoria', '0193A2B4-7C1D-7E2F-8A9B-0C1D2E3F4A5B', '0193a2b4-7c1d-7e2f-8a9b-0c1d2e3f4a5b'],
  ])('chave Pix válida do tipo %s é aceita e guardada normalizada', async (tipo, chave, normalizada) => {
    const corpo = { ...BASE, dadosBancarios: { tipoChavePix: tipo, chavePix: chave } };
    const { id } = await criada(app, c.sessao, corpo);

    const detalhe = DetalhadaResposta.parse((await obter(app, c.sessao, id)).body).dados;

    expect(detalhe.dadosBancarios).toMatchObject({ tipoChavePix: tipo, chavePix: normalizada });
  });
});

describe('PATCH /pessoas/:id → 400 validacao, sem gravar', () => {
  it.each([
    ['tipoPessoa sem documento', { versao: 1, tipoPessoa: 'pj' }, 'documento'],
    ['documento sem tipoPessoa', { versao: 1, documento: CPF }, 'tipoPessoa'],
    ['ehCliente sem ehFornecedor', { versao: 1, ehCliente: false }, 'ehFornecedor'],
    ['nenhum papel', { versao: 1, ehCliente: false, ehFornecedor: false }, 'ehCliente'],
    ['PF com CNPJ', { versao: 1, tipoPessoa: 'pf', documento: CNPJ_ALFANUMERICO }, 'documento'],
    ['sem versao', { nome: 'Outra' }, 'versao'],
    ['só a versao', { versao: 1 }, ''],
    ['ativo (só pelas ações)', { versao: 1, ativo: false }, ''],
    ['campo extra', { versao: 1, apelido: 'Mari' }, ''],
    ['nome acima de 150', { versao: 1, nome: MUITO_LONGO }, 'nome'],
    ['nome null (obrigatório)', { versao: 1, nome: null }, 'nome'],
    [
      'conta incompleta',
      { versao: 1, dadosBancarios: { banco: '341', agencia: '1' } },
      'dadosBancarios.conta',
    ],
  ])('%s', async (_caso, corpo, caminho) => {
    const { id } = await criada(app, c.sessao);

    const resposta = await alterar(app, c.sessao, id).send(corpo);

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(caminhosDe(resposta)).toContain(caminho);
    expect((await linhaDa(id)).versao).toBe(1);
  });

  it('id que não é UUID → 400 validacao', async () => {
    const resposta = await alterar(app, c.sessao, 'nao-e-uuid').send({ versao: 1, nome: 'Outra' });
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });
});

describe('ações e listagem → 400', () => {
  it.each([
    ['sem versao', {}],
    ['versao zero', { versao: 0 }],
    ['campo extra', { versao: 1, motivo: 'x' }],
  ])('desativar %s → 400 validacao', async (_caso, corpo) => {
    const { id } = await criada(app, c.sessao);
    const resposta = await request(app)
      .post(`${ROTA}/${id}/desativar`)
      .set('Cookie', `sid=${c.sessao.sid}`)
      .set('X-CSRF-Token', c.sessao.csrf)
      .set('Idempotency-Key', novaChave('pessoas'))
      .send(corpo);
    expect(resposta.status).toBe(400);
    expect((await linhaDa(id)).ativo).toBe(true);
  });

  it.each([
    ['cursor ilegível', { cursor: 'lixo' }, 'cursor_invalido'],
    ['papel fora da lista', { papel: 'funcionario' }, 'validacao'],
    ['ativo fora de true/false', { ativo: 'sim' }, 'validacao'],
    ['busca vazia', { busca: '   ' }, 'validacao'],
    ['busca acima de 100', { busca: 'x'.repeat(101) }, 'validacao'],
    ['limite zero', { limite: 0 }, 'validacao'],
  ])('GET /pessoas com %s → 400 %s', async (_caso, query, codigo) => {
    const resposta = await leitura(request(app).get(ROTA).query(query), c.sessao);
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe(codigo);
  });
});
