// S3.6 · /contas: cada 400 da entrada pela rota real (cenários 3–9 do parecer). O validator de
// unidade cobre o formato; aqui se prova que a rota usa o validator certo, devolve `validacao` com o
// caminho e não grava nada. Os aceites de borda do dinheiro ("0", "10", "10.5") ficam aqui também.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario, type CenarioDeEquipe } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  alterar,
  auditoriasDa,
  BANCO,
  CAIXA,
  contasDaEmpresa,
  criada,
  criar,
  leitura,
  linhaDa,
  ROTA,
  TRIO,
} from './cenario-de-contas.js';

afterAll(encerrarTudo);

let app: Express;
let c: CenarioDeEquipe;

beforeAll(async () => {
  app = novaApp();
  c = await cenario(app, { nomeDaEmpresa: 'Validação de Contas' });
});

const Campos = z.array(z.object({ caminho: z.string(), mensagem: z.string() }));

function caminhosDe(resposta: Response): string[] {
  return Campos.parse(erroDe(resposta).detalhes.campos).map((campo) => campo.caminho);
}

let sequencia = 0;
function nomeNovo(): string {
  sequencia += 1;
  return `Conta ${String(sequencia)}`;
}

describe('RN-06 · saldoInicial aceito e normalizado (cenários 3 e 4)', () => {
  it.each([
    ['"0"', '0', '0.00'],
    ['"0.00"', '0.00', '0.00'],
    ['"-0.00" (nunca "-0.00" na saída)', '-0.00', '0.00'],
    ['"-0"', '-0', '0.00'],
    ['"10"', '10', '10.00'],
    ['"10.5"', '10.5', '10.50'],
    ['"-10.5"', '-10.5', '-10.50'],
  ])('%s → 201 com saldoInicial e saldoAtual normalizados', async (_caso, enviado, esperado) => {
    const conta = await criada(app, c.sessao, { ...CAIXA, nome: nomeNovo(), saldoInicial: enviado });

    expect(conta).toMatchObject({ saldoInicial: esperado, saldoAtual: esperado });
    expect(await linhaDa(conta.id)).toMatchObject({ saldo_inicial: esperado, saldo_atual: esperado });
  });
});

describe('POST /contas → 400 validacao, sem gravar', () => {
  it.each([
    // cenário 6: acima do limite de numeric(15,2)
    ['saldo 10000000000000.00', { ...CAIXA, saldoInicial: '10000000000000.00' }, 'saldoInicial'],
    ['saldo -10000000000000.00', { ...CAIXA, saldoInicial: '-10000000000000.00' }, 'saldoInicial'],
    // cenário 7: mais de 2 casas, sem arredondar
    ['saldo 1.234', { ...CAIXA, saldoInicial: '1.234' }, 'saldoInicial'],
    ['saldo -0.001', { ...CAIXA, saldoInicial: '-0.001' }, 'saldoInicial'],
    // cenário 8: formatos recusados
    ['saldo "+10.00"', { ...CAIXA, saldoInicial: '+10.00' }, 'saldoInicial'],
    ['saldo "1,50"', { ...CAIXA, saldoInicial: '1,50' }, 'saldoInicial'],
    ['saldo "01.00"', { ...CAIXA, saldoInicial: '01.00' }, 'saldoInicial'],
    ['saldo " 10.00"', { ...CAIXA, saldoInicial: ' 10.00' }, 'saldoInicial'],
    ['saldo "10.00 "', { ...CAIXA, saldoInicial: '10.00 ' }, 'saldoInicial'],
    ['saldo ""', { ...CAIXA, saldoInicial: '' }, 'saldoInicial'],
    ['saldo "10."', { ...CAIXA, saldoInicial: '10.' }, 'saldoInicial'],
    ['saldo "1e3"', { ...CAIXA, saldoInicial: '1e3' }, 'saldoInicial'],
    ['saldo número JSON 10', { ...CAIXA, saldoInicial: 10 }, 'saldoInicial'],
    ['saldo null', { ...CAIXA, saldoInicial: null }, 'saldoInicial'],
    ['sem saldoInicial', { tipo: 'caixa', nome: 'Caixa', dataSaldoInicial: '2026-12-01' }, 'saldoInicial'],
    // cenário 9 e campos que só o sistema muda
    ['saldoAtual no corpo', { ...CAIXA, saldoAtual: '0.00' }, ''],
    ['ativo no corpo', { ...CAIXA, ativo: false }, ''],
    ['versao no corpo', { ...CAIXA, versao: 1 }, ''],
    ['campo desconhecido', { ...CAIXA, apelido: 'Gaveta' }, ''],
    ['chave "banco" (sensível) no lugar de bancoCodigo', { ...BANCO, banco: '341' }, ''],
    // data de corte
    ['sem dataSaldoInicial', { tipo: 'caixa', nome: 'Caixa', saldoInicial: '0.00' }, 'dataSaldoInicial'],
    ['data inexistente 2026-02-30', { ...CAIXA, dataSaldoInicial: '2026-02-30' }, 'dataSaldoInicial'],
    ['data em outro formato 01/12/2026', { ...CAIXA, dataSaldoInicial: '01/12/2026' }, 'dataSaldoInicial'],
    // tipo
    ['tipo fora da lista', { ...CAIXA, tipo: 'cartao' }, 'tipo'],
    ['sem tipo', { nome: 'Caixa', saldoInicial: '0.00', dataSaldoInicial: '2026-12-01' }, 'tipo'],
    // trio (D48 f)
    ['trio incompleto (sem conta)', { ...BANCO, conta: null }, 'bancoCodigo'],
    ['trio incompleto (só bancoCodigo)', { ...CAIXA, tipo: 'aplicacao', bancoCodigo: '341' }, 'bancoCodigo'],
    ['trio em caixa', { ...CAIXA, ...TRIO }, 'bancoCodigo'],
    ['banco sem trio', { ...CAIXA, tipo: 'banco' }, 'bancoCodigo'],
    ['bancoCodigo com 4 dígitos', { ...BANCO, bancoCodigo: '0341' }, 'bancoCodigo'],
    ['agência com letra', { ...BANCO, agencia: '12A4' }, 'agencia'],
    // nome
    ['sem nome', { tipo: 'caixa', saldoInicial: '0.00', dataSaldoInicial: '2026-12-01' }, 'nome'],
    ['nome vazio', { ...CAIXA, nome: '' }, 'nome'],
    ['nome só com espaços', { ...CAIXA, nome: '   ' }, 'nome'],
    ['nome só com tab', { ...CAIXA, nome: '\t' }, 'nome'],
    ['nome só com "\\n"', { ...CAIXA, nome: '\n' }, 'nome'],
    ['nome com tab no meio', { ...CAIXA, nome: 'Caixa\tloja' }, 'nome'],
    ['nome acima de 100', { ...CAIXA, nome: 'x'.repeat(101) }, 'nome'],
  ])('%s', async (_caso, corpo, caminho) => {
    const antes = await contasDaEmpresa(c.empresa);

    const resposta = await criar(app, c.sessao, corpo);

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(caminhosDe(resposta)).toContain(caminho);
    expect(await contasDaEmpresa(c.empresa)).toBe(antes);
  });

  it('aplicacao e gateway aceitam o trio opcional (com ou sem)', async () => {
    const semTrio = await criar(app, c.sessao, { ...CAIXA, tipo: 'gateway', nome: nomeNovo() });
    const comTrio = await criar(app, c.sessao, {
      ...BANCO,
      tipo: 'aplicacao',
      nome: nomeNovo(),
      bancoCodigo: '001',
    });

    expect([semTrio.status, comTrio.status]).toEqual([201, 201]);
  });

  it('nome com espaços nas pontas é gravado aparado', async () => {
    const conta = await criada(app, c.sessao, { ...CAIXA, nome: '  Caixa aparado  ' });
    expect(conta.nome).toBe('Caixa aparado');
  });
});

describe('PATCH /contas/:id → 400 validacao, sem gravar', () => {
  it.each([
    ['só a versao', { versao: 1 }, ''],
    ['sem versao', { nome: 'Outro' }, 'versao'],
    ['versao zero', { versao: 0, nome: 'Outro' }, 'versao'],
    ['versao texto', { versao: '1', nome: 'Outro' }, 'versao'],
    ['tipo sem o trio', { versao: 1, tipo: 'banco' }, 'bancoCodigo'],
    ['trio sem o tipo', { versao: 1, ...TRIO }, 'tipo'],
    [
      'tipo banco com trio null',
      { versao: 1, tipo: 'banco', bancoCodigo: null, agencia: null, conta: null },
      'bancoCodigo',
    ],
    ['tipo caixa com trio', { versao: 1, tipo: 'caixa', ...TRIO }, 'bancoCodigo'],
    ['saldoAtual no corpo', { versao: 1, saldoAtual: '10.00' }, ''],
    ['ativo no corpo', { versao: 1, ativo: false }, ''],
    ['campo desconhecido', { versao: 1, apelido: 'Gaveta' }, ''],
    ['saldo "1,50"', { versao: 1, saldoInicial: '1,50' }, 'saldoInicial'],
    ['saldo número JSON', { versao: 1, saldoInicial: 10 }, 'saldoInicial'],
    ['saldo null', { versao: 1, saldoInicial: null }, 'saldoInicial'],
    ['saldo com 3 casas', { versao: 1, saldoInicial: '0.001' }, 'saldoInicial'],
    ['dataSaldoInicial null', { versao: 1, dataSaldoInicial: null }, 'dataSaldoInicial'],
    ['nome null', { versao: 1, nome: null }, 'nome'],
    ['nome só com tab', { versao: 1, nome: '\t' }, 'nome'],
    ['nome só com "\\n"', { versao: 1, nome: '\n' }, 'nome'],
    ['nome em branco', { versao: 1, nome: '  ' }, 'nome'],
  ])('%s', async (_caso, corpo, caminho) => {
    const { id } = await criada(app, c.sessao, { ...CAIXA, nome: nomeNovo() });

    const resposta = await alterar(app, c.sessao, id).send(corpo);

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(caminhosDe(resposta)).toContain(caminho);
    expect((await linhaDa(id)).versao).toBe(1);
    expect(await auditoriasDa(id)).toHaveLength(1);
  });

  it('id que não é UUID → 400 validacao', async () => {
    const resposta = await alterar(app, c.sessao, 'nao-e-uuid').send({ versao: 1, nome: 'Outro' });
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });
});

describe('ações e listagem → 400', () => {
  it.each([
    ['sem versao', {}],
    ['versao zero', { versao: 0 }],
    ['versao negativa', { versao: -1 }],
    ['campo extra', { versao: 1, motivo: 'x' }],
  ])('desativar %s → 400 validacao, conta continua ativa', async (_caso, corpo) => {
    const { id } = await criada(app, c.sessao, { ...CAIXA, nome: nomeNovo() });
    const resposta = await request(app)
      .post(`${ROTA}/${id}/desativar`)
      .set('Cookie', `sid=${c.sessao.sid}`)
      .set('X-CSRF-Token', c.sessao.csrf)
      .set('Idempotency-Key', novaChave('contas'))
      .send(corpo);
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(await linhaDa(id)).toMatchObject({ ativo: true, versao: 1 });
  });

  it.each([
    ['ativo fora de true/false', { ativo: 'sim' }],
    ['ativo 1', { ativo: '1' }],
    ['tipo fora da lista', { tipo: 'cartao' }],
    ['filtro desconhecido', { busca: 'itau' }],
    ['paginação (não existe aqui)', { limite: 10 }],
  ])('GET /contas com %s → 400 validacao', async (_caso, query) => {
    const resposta = await leitura(request(app).get(ROTA).query(query), c.sessao);
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });

  it('GET /contas/:id com id que não é UUID → 400 validacao', async () => {
    const resposta = await leitura(request(app).get(`${ROTA}/nao-e-uuid`), c.sessao);
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
  });
});
