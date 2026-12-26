import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import express, { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { App } from '../../app.js';
import { Env } from '../../config/env.js';
import { montarContainer } from '../../container.js';
import { contratoEmTexto, ROTAS_DOCUMENTADAS } from '../contrato.js';
import { comRegistroDeMontagem, rotasRegistradas } from './rotas-do-express.js';

// O pool do Postgres só conecta no primeiro uso; rotas que tocam o banco respondem 500, não 404.
const env = Env.carregar({
  DATABASE_URL: 'postgres://x:y@localhost:5432/z',
  LOG_LEVEL: 'silent',
  COOKIE_SEGREDO: 'segredo-de-teste-com-mais-de-32-caracteres',
});
const app = comRegistroDeMontagem(() => new App(montarContainer(env)).montar());

const PREFIXO = '/api/v1';
const CorpoErro = z.object({ erro: z.object({ codigo: z.string() }) }).partial();

const Parametro = z.object({ name: z.string(), in: z.string() });
const Operacao = z.object({
  operationId: z.string(),
  'x-idempotente': z.boolean().optional(),
  'x-sem-idempotencia': z.string().optional(),
  parameters: z.array(Parametro).optional(),
  requestBody: z
    .object({
      content: z.object({ 'application/json': z.object({ schema: z.record(z.string(), z.unknown()) }) }),
    })
    .optional(),
});
const Variantes = z.object({ oneOf: z.array(z.record(z.string(), z.unknown())).optional() });
const Documento = z.object({ paths: z.record(z.string(), z.record(z.string(), Operacao)) });

function operacoesDoJson(): { chave: string; metodo: string; operacao: z.infer<typeof Operacao> }[] {
  const { paths } = Documento.parse(JSON.parse(contratoEmTexto()));
  return Object.entries(paths).flatMap(([chave, metodos]) =>
    Object.entries(metodos).map(([metodo, operacao]) => ({ chave, metodo, operacao })),
  );
}

/**
 * Lista fechada de mutações sem Idempotency-Key. Entrar nela exige decisão registrada (P06):
 * auth.login (sem sessão antes do login; a resposta traz o csrfToken) e auth.trocarOrganizacao
 * (naturalmente idempotente; a troca muda a empresa que compõe a chave).
 */
const MUTACOES_SEM_IDEMPOTENCIA: readonly string[] = [
  'auth.login',
  'auth.trocarOrganizacao',
  'auth.esqueciSenha',
  'auth.redefinirSenha',
  'auth.aceitarConvite',
  // S2.4a (D36): devolvem segredo TOTP ou códigos de recuperação em claro uma única vez; a
  // idempotência guardaria a resposta (`.claude/rules/api.md`: rota que devolve segredo não usa).
  'auth.segundoFator.iniciarCadastro',
  'auth.segundoFator.confirmarCadastro',
  'auth.segundoFator.regenerarCodigos',
  // S2.4a (D36): o corpo traz o código do 2FA; o anti-replay já existe (passo TOTP usado uma vez,
  // código de recuperação consumido), e a chave guardaria o pedido com o código.
  'auth.segundoFator.verificar',
  // S2.5 (D38): autocadastro público, como o esqueci a senha (sem sessão para compor a chave; a
  // resposta é sempre a mesma) e a confirmação com o token de uso único do link.
  'cadastro.criar',
  'cadastro.confirmar',
  // S2.7 (D40): a resposta traz a URL pré-assinada do envio (segredo de curta duração); a chave a
  // guardaria por 48 h. Repetir o pedido só cria outro registro pendente.
  'arquivos.pedirEnvio',
  // S2.9 (D42, revisão de segurança): leituras de suporte por POST (motivo no corpo, CSRF); repetir
  // só lê de novo e grava outra auditoria de acesso excepcional.
  'plataforma.suporte.equipe',
  'plataforma.suporte.arquivos',
  // S4.9 (D59 c): leitura da linha digitável por POST (a linha vai no corpo, fora da URL); não
  // grava nem audita, repetir só lê de novo.
  'titulos.lerLinhaDigitavel',
];

function cabecalhoDeIdempotencia(operacao: z.infer<typeof Operacao>): z.infer<typeof Parametro> | undefined {
  return operacao.parameters?.find((p) => p.name === 'Idempotency-Key' && p.in === 'header');
}

function chave(metodo: string, caminho: string): string {
  return `${metodo.toUpperCase()} ${caminho}`;
}

const documentadas = ROTAS_DOCUMENTADAS.map((rota) => chave(rota.metodo, `${PREFIXO}${rota.caminho}`));

describe('Contrato OpenAPI (P05)', () => {
  it('contrato/openapi.json está em dia com o código (rode npm run openapi)', () => {
    const commitado = readFileSync(new URL('../../../contrato/openapi.json', import.meta.url), 'utf8');
    expect(commitado.replace(/\r\n/g, '\n')).toBe(contratoEmTexto());
  });

  it('cada operação tem um operationId único', () => {
    const ids = ROTAS_DOCUMENTADAS.map((rota) => rota.operacao);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('não há duas rotas documentadas com o mesmo método e caminho', () => {
    expect(new Set(documentadas).size).toBe(documentadas.length);
  });

  it.each(ROTAS_DOCUMENTADAS.map((rota) => [rota.metodo, rota.caminho] as const))(
    'a rota documentada %s %s existe na API',
    async (metodo, caminho) => {
      const url = `${PREFIXO}${caminho.replace(/:\w+/g, randomUUID())}`;
      const resposta = await request(app)[metodo](url).send({});
      expect(CorpoErro.parse(resposta.body).erro?.codigo).not.toBe('rota_inexistente');
    },
  );

  it('toda rota registrada no Express está no contrato, e vice-versa', () => {
    const registradas = rotasRegistradas(app).map((rota) => chave(rota.metodo, rota.caminho));
    expect(registradas.length).toBeGreaterThan(0);
    expect([...new Set(registradas)].sort()).toEqual([...new Set(documentadas)].sort());
  });

  it('toda mutação declara idempotente: true, salvo as da lista fechada de exceções', () => {
    const semChave = ROTAS_DOCUMENTADAS.filter((rota) => rota.metodo !== 'get' && rota.idempotente !== true);
    expect(semChave.map((rota) => rota.operacao).sort()).toEqual([...MUTACOES_SEM_IDEMPOTENCIA].sort());
  });

  it('cada exceção da lista fechada declara semIdempotencia com o motivo e não declara idempotente', () => {
    for (const operacao of MUTACOES_SEM_IDEMPOTENCIA) {
      const rota = ROTAS_DOCUMENTADAS.find((r) => r.operacao === operacao);
      expect(rota, operacao).toBeDefined();
      expect(rota?.metodo, operacao).not.toBe('get');
      expect(rota?.semIdempotencia?.trim().length ?? 0, operacao).toBeGreaterThan(0);
      expect(rota?.idempotente, operacao).toBeUndefined();
    }
  });

  it('semIdempotencia só aparece nas operações da lista fechada', () => {
    const comExcecao = ROTAS_DOCUMENTADAS.filter((rota) => rota.semIdempotencia !== undefined);
    expect(comExcecao.map((rota) => rota.operacao).sort()).toEqual([...MUTACOES_SEM_IDEMPOTENCIA].sort());
  });

  it('no JSON, toda mutação fora da lista tem x-idempotente: true e o header Idempotency-Key', () => {
    const mutacoes = operacoesDoJson().filter(
      ({ metodo, operacao }) => metodo !== 'get' && !MUTACOES_SEM_IDEMPOTENCIA.includes(operacao.operationId),
    );
    expect(mutacoes.length).toBeGreaterThan(0);
    for (const { chave: caminho, metodo, operacao } of mutacoes) {
      expect(operacao['x-idempotente'], `${metodo} ${caminho}`).toBe(true);
      expect(operacao, `${metodo} ${caminho}`).not.toHaveProperty('x-sem-idempotencia');
      expect(cabecalhoDeIdempotencia(operacao), `${metodo} ${caminho}`).toBeDefined();
    }
  });

  it('no JSON, as exceções têm x-idempotente: false, x-sem-idempotencia e nenhum header Idempotency-Key', () => {
    const excecoes = operacoesDoJson().filter(({ operacao }) =>
      MUTACOES_SEM_IDEMPOTENCIA.includes(operacao.operationId),
    );
    expect(excecoes.map(({ operacao }) => operacao.operationId).sort()).toEqual(
      [...MUTACOES_SEM_IDEMPOTENCIA].sort(),
    );
    for (const { chave: caminho, metodo, operacao } of excecoes) {
      expect(operacao['x-idempotente'], `${metodo} ${caminho}`).toBe(false);
      expect(operacao['x-sem-idempotencia']?.trim().length ?? 0, `${metodo} ${caminho}`).toBeGreaterThan(0);
      expect(cabecalhoDeIdempotencia(operacao), `${metodo} ${caminho}`).toBeUndefined();
    }
  });

  it('todo corpo declarado recusa campo desconhecido (additionalProperties: false)', () => {
    for (const { chave: caminho, metodo, operacao } of operacoesDoJson()) {
      const schema = operacao.requestBody?.content['application/json'].schema;
      if (schema === undefined) continue;
      // Corpo com variantes (discriminatedUnion): cada uma recusa por si.
      const variantes = Variantes.parse(schema).oneOf ?? [schema];
      expect(variantes.length, `${metodo} ${caminho}`).toBeGreaterThan(0);
      for (const variante of variantes) {
        expect(variante.additionalProperties, `${metodo} ${caminho}`).toBe(false);
      }
    }
  });

  it('regras citam códigos RN-xx válidos (RN-07, RN-07a)', () => {
    const regras = ROTAS_DOCUMENTADAS.flatMap((rota) => rota.regras ?? []);
    expect(regras.filter((regra) => !/^RN-\d+[a-z]?$/.test(regra))).toEqual([]);
  });
});

describe('Listagem de rotas do Express 5 (base da comparação acima)', () => {
  const vazio: express.RequestHandler = (_req, res) => {
    res.end();
  };

  it('acha rotas em sub-routers aninhados, com o caminho completo e todos os métodos', () => {
    const sonda = comRegistroDeMontagem(() => {
      const aplicacao = express();
      aplicacao.use(express.json());
      const titulos = Router().get('/', vazio).post('/:id/baixar', vazio).patch('/:id', vazio);
      aplicacao.use(PREFIXO, Router().use('/titulos', titulos).get('/saude', vazio));
      return aplicacao;
    });
    expect(rotasRegistradas(sonda).map((rota) => chave(rota.metodo, rota.caminho))).toEqual([
      'GET /api/v1/titulos',
      'POST /api/v1/titulos/:id/baixar',
      'PATCH /api/v1/titulos/:id',
      'GET /api/v1/saude',
    ]);
  });

  it('falha alto se um sub-router foi montado fora do registro (prefixo desconhecido)', () => {
    const aplicacao = express();
    aplicacao.use(PREFIXO, Router().get('/x', vazio));
    expect(() => rotasRegistradas(aplicacao)).toThrow(/prefixo desconhecido/);
  });
});
