// S2.5 · autocadastro (D38), cenários de risco no Postgres real: corridas de e-mail e de documento
// (barreira determinística), rate limit por IP e por e-mail (5 e 3 por hora; 503 sem Valkey),
// anti-enumeração (as respostas dos ramos são idênticas) e corpo inválido.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { criarUsuario, encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { eventosDo } from '../../auth/__tests__/cenario-de-senha.js';
import { appAtrasDoProxy, appComRepository, appComValkeyFora, encerrarApps } from './app-de-cadastro.js';
import { CadastroRepositoryComBarreira } from './cadastro-repository-com-barreira.js';
import {
  cadastrar,
  cadastroDoEmail,
  cnpjNovo,
  corpoDoCadastro,
  emailDoCadastro,
  empresasComDocumento,
  eventosComEmail,
  ROTA,
} from './cenario-de-cadastro.js';

const ACEITO = { dados: { recebido: true } };

let app: Express;

beforeEach(() => {
  app = novaApp();
});

afterAll(async () => {
  await encerrarApps();
  await encerrarTudo();
});

function definido<T>(valor: T | null | undefined): T {
  if (valor === null || valor === undefined) throw new Error('esperava um valor');
  return valor;
}

async function cadastrarDoIp(alvo: Express, ip: string, corpo: object): Promise<Response> {
  return request(alvo).post(ROTA).set('X-Forwarded-For', ip).send(corpo);
}

describe('Corridas do autocadastro (S2.5)', () => {
  it('mesmo e-mail e documentos diferentes ao mesmo tempo: um cadastro só, os dois 202, o outro avisa conta existente', async () => {
    const alvo = appComRepository(new CadastroRepositoryComBarreira(2));
    const email = emailDoCadastro();
    const [docA, docB] = [cnpjNovo(), cnpjNovo()];
    const respostas = await Promise.all([
      cadastrar(alvo, corpoDoCadastro({ email, documento: docA })),
      cadastrar(alvo, corpoDoCadastro({ email, documento: docB })),
    ]);
    expect(respostas.map(retrato).map((r) => [r.status, r.corpo])).toEqual([
      [202, ACEITO],
      [202, ACEITO],
    ]);
    const cadastro = definido(await cadastroDoEmail(email));
    expect((await empresasComDocumento(docA)) + (await empresasComDocumento(docB))).toBe(1);
    expect(await eventosDo(cadastro.usuarioId, 'cadastro.verificacao_solicitada')).toHaveLength(1);
    expect(await eventosDo(cadastro.usuarioId, 'cadastro.conta_existente')).toHaveLength(1);
  });

  it('mesmo documento com e-mails diferentes ao mesmo tempo: uma empresa só, os dois 202, o outro e-mail recebe o aviso de documento', async () => {
    const alvo = appComRepository(new CadastroRepositoryComBarreira(2));
    const documento = cnpjNovo();
    const emails = [emailDoCadastro(), emailDoCadastro()];
    const respostas = await Promise.all(
      emails.map(async (email) => cadastrar(alvo, corpoDoCadastro({ email, documento }))),
    );
    expect(respostas.map(retrato).map((r) => [r.status, r.corpo])).toEqual([
      [202, ACEITO],
      [202, ACEITO],
    ]);
    expect(await empresasComDocumento(documento)).toBe(1);
    const cadastros = await Promise.all(emails.map(async (email) => cadastroDoEmail(email)));
    const vencedor = cadastros.findIndex((c) => c !== null);
    const perdedor = 1 - vencedor;
    expect(cadastros[perdedor]).toBeNull();
    expect(await eventosComEmail(definido(emails[perdedor]))).toEqual([
      { tipo: 'cadastro.documento_existente', organizacaoId: null },
    ]);
    expect(await eventosComEmail(definido(emails[vencedor]))).toEqual([]);
  });
});

describe('Rate limit do autocadastro (S2.5): 5 por IP e 3 por e-mail a cada hora', () => {
  it('a 6ª chamada do mesmo IP → 429 limite_excedido, sem gravar; outro IP segue passando', async () => {
    const alvo = appAtrasDoProxy();
    for (let i = 0; i < 5; i += 1) {
      expect((await cadastrarDoIp(alvo, '203.0.113.10', corpoDoCadastro())).status).toBe(202);
    }
    const email = emailDoCadastro();
    const sexta = await cadastrarDoIp(alvo, '203.0.113.10', corpoDoCadastro({ email }));
    expect(sexta.status).toBe(429);
    expect(erroDe(sexta).codigo).toBe('limite_excedido');
    expect(await cadastroDoEmail(email)).toBeNull();
    expect((await cadastrarDoIp(alvo, '203.0.113.11', corpoDoCadastro())).status).toBe(202);
  });

  it('a 4ª chamada do mesmo e-mail, de IPs diferentes → 429', async () => {
    const alvo = appAtrasDoProxy();
    const email = emailDoCadastro();
    for (const ip of ['198.51.100.1', '198.51.100.2', '198.51.100.3']) {
      expect((await cadastrarDoIp(alvo, ip, corpoDoCadastro({ email }))).status).toBe(202);
    }
    const quarta = await cadastrarDoIp(alvo, '198.51.100.4', corpoDoCadastro({ email }));
    expect(quarta.status).toBe(429);
    expect(erroDe(quarta).codigo).toBe('limite_excedido');
  });

  it('o e-mail em maiúsculas e com espaços conta no mesmo balde', async () => {
    const alvo = appAtrasDoProxy();
    const email = emailDoCadastro();
    const variantes = [email, email.toUpperCase(), `  ${email.replace('cadastro', 'CaDaStRo')} `];
    for (const [i, variante] of variantes.entries()) {
      const resposta = await cadastrarDoIp(
        alvo,
        `192.0.2.${String(i + 1)}`,
        corpoDoCadastro({ email: variante }),
      );
      expect(resposta.status).toBe(202);
    }
    const quarta = await cadastrarDoIp(alvo, '192.0.2.9', corpoDoCadastro({ email: email.toUpperCase() }));
    expect(quarta.status).toBe(429);
  });

  it('sem proxy confiável, X-Forwarded-For forjado não abre balde novo por IP', async () => {
    for (let i = 0; i < 5; i += 1) {
      const resposta = await cadastrarDoIp(app, `10.9.8.${String(i)}`, corpoDoCadastro());
      expect(resposta.status).toBe(202);
    }
    expect((await cadastrarDoIp(app, '10.9.8.200', corpoDoCadastro())).status).toBe(429);
  });

  it('Valkey configurado e fora → 503 limite_indisponivel (fechado), sem gravar', async () => {
    const email = emailDoCadastro();
    const resposta = await cadastrar(appComValkeyFora(), corpoDoCadastro({ email }));
    expect(resposta.status).toBe(503);
    expect(erroDe(resposta).codigo).toBe('limite_indisponivel');
    expect(await cadastroDoEmail(email)).toBeNull();
  });
});

/**
 * Cabeçalhos da resposta sem os que mudam a cada requisição (data e id da requisição). Na
 * `ratelimit-policy`, o `pk` (chave da partição) é o hash do balde, que muda com o e-mail do
 * pedido, não com o ramo: sai da comparação.
 */
function cabecalhosEstaveis(resposta: Response): Record<string, unknown> {
  const variaveis = new Set(['date', 'x-request-id']);
  const cabecalhos: Record<string, unknown> = resposta.headers;
  const estaveis = Object.entries(cabecalhos).filter(([nome]) => !variaveis.has(nome));
  return Object.fromEntries(
    estaveis.map(([nome, valor]) => [
      nome,
      typeof valor === 'string' ? valor.replace(/pk=:[^:]*:/g, 'pk') : valor,
    ]),
  );
}

function retrato(resposta: Response): {
  status: number;
  corpo: unknown;
  cabecalhos: Record<string, unknown>;
} {
  return { status: resposta.status, corpo: resposta.body, cabecalhos: cabecalhosEstaveis(resposta) };
}

describe('Anti-enumeração do autocadastro (S2.5, D38)', () => {
  it('cadastro novo, conta existente, documento existente e honeypot: status, corpo e cabeçalhos idênticos', async () => {
    const conta = await criarUsuario();
    const documentoUsado = cnpjNovo();
    expect((await cadastrar(novaApp(), corpoDoCadastro({ documento: documentoUsado }))).status).toBe(202);
    const pedidos = [
      corpoDoCadastro(),
      corpoDoCadastro({ email: conta.email }),
      corpoDoCadastro({ documento: documentoUsado }),
      corpoDoCadastro({ extras: { site: 'http://spam.example' } }),
    ];
    const retratos = [];
    for (const corpo of pedidos) retratos.push(retrato(await cadastrar(novaApp(), corpo)));
    const [primeiro] = retratos;
    expect(primeiro?.status).toBe(202);
    expect(primeiro?.corpo).toEqual(ACEITO);
    for (const outro of retratos.slice(1)) expect(outro).toEqual(primeiro);
  });
});

function semCampo(corpo: Record<string, unknown>, campo: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(corpo).filter(([nome]) => nome !== campo));
}

describe('Corpo inválido no autocadastro (S2.5) → 400 validacao, sem gravar', () => {
  const email = (): string => emailDoCadastro();
  it.each([
    [
      'aceiteDosTermos false',
      (e: string) => corpoDoCadastro({ email: e, extras: { aceiteDosTermos: false } }),
    ],
    ['aceiteDosTermos ausente', (e: string) => semCampo(corpoDoCadastro({ email: e }), 'aceiteDosTermos')],
    [
      'aceiteDosTermos "true" (texto)',
      (e: string) => corpoDoCadastro({ email: e, extras: { aceiteDosTermos: 'true' } }),
    ],
    [
      'campo extra na raiz',
      (e: string) => corpoDoCadastro({ email: e, extras: { senha: 'Senha-Forte-2026' } }),
    ],
    [
      'campo extra no admin',
      (e: string) => ({ ...corpoDoCadastro({ email: e }), admin: { nome: 'A', email: e, papel: 'x' } }),
    ],
    ['e-mail inválido', (_e: string) => corpoDoCadastro({ email: 'nao-e-email' })],
    [
      'documento com dígito errado',
      (e: string) => corpoDoCadastro({ email: e, documento: '11222333000100' }),
    ],
    ['documento curto', (e: string) => corpoDoCadastro({ email: e, documento: '123' })],
  ])('%s', async (_caso, montar) => {
    const endereco = email();
    const resposta = await cadastrar(app, montar(endereco));
    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('validacao');
    expect(await cadastroDoEmail(endereco)).toBeNull();
  });
});
