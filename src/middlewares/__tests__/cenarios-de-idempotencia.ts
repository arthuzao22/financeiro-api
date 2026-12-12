import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { ArmazemDeIdempotencia } from '../../infra/idempotencia/armazem-de-idempotencia.js';
import { EMPRESA, USUARIO, montarAppDeIdempotencia, type AppDeIdempotencia } from './app-de-idempotencia.js';

interface Ator {
  readonly usuarioId: string;
  /** null: sessão sem empresa ativa (o cabeçalho de empresa não vai). */
  readonly organizacaoId: string | null;
}

const novoAtor = (): Ator => ({ usuarioId: randomUUID(), organizacaoId: randomUUID() });
const novaChave = (): string => `chave-${randomUUID()}`;

function post(
  montado: AppDeIdempotencia,
  ator: Ator,
  envio: { rota: string; chave: string | null },
): request.Test {
  const { rota, chave } = envio;
  const req = request(montado.app).post(`/api/v1${rota}`).set(USUARIO, ator.usuarioId);
  const comEmpresa = ator.organizacaoId === null ? req : req.set(EMPRESA, ator.organizacaoId);
  return chave === null ? comEmpresa : comEmpresa.set('idempotency-key', chave);
}

/**
 * Cenários do middleware `idempotencia(armazem)` (docs/04 P04: repetição e conflito), rodados
 * com o armazém em memória (unidade) e com o `IdempotenciaRepository` no Postgres (integração).
 */
export function descreverMiddlewareDeIdempotencia(
  nome: string,
  criarArmazem: () => ArmazemDeIdempotencia,
): void {
  const montar = (): AppDeIdempotencia => montarAppDeIdempotencia(criarArmazem());

  describe(`idempotencia (${nome}): entrada`, () => {
    it('sem solicitante (rota não autenticada) responde 401 e não executa', async () => {
      const montado = montar();
      const resposta = await request(montado.app).post('/api/v1/titulos').set('idempotency-key', novaChave());

      expect(resposta.status).toBe(401);
      expect(resposta.body).toMatchObject({ erro: { codigo: 'nao_autenticado' } });
      expect(montado.execucoes).toEqual({});
    });

    it.each([
      ['ausente', null],
      ['curta (7)', 'abcdefg'],
      ['longa (101)', 'a'.repeat(101)],
      ['com caractere fora de [\\w-]', 'chave com espaco'],
      ['com ponto', 'chave.invalida'],
    ])('Idempotency-Key %s → 400 idempotency_key_obrigatoria e não executa', async (_caso, chave) => {
      const montado = montar();
      const resposta = await post(montado, novoAtor(), { rota: '/titulos', chave }).send({ valor: '10.00' });

      expect(resposta.status).toBe(400);
      expect(resposta.body).toMatchObject({ erro: { codigo: 'idempotency_key_obrigatoria' } });
      expect(montado.execucoes).toEqual({});
    });

    it('chaves nos limites (8 e 100 caracteres, com _ e -) são aceitas', async () => {
      const montado = montar();
      const ator = novoAtor();

      expect((await post(montado, ator, { rota: '/titulos', chave: 'a_b-c_d-' }).send({})).status).toBe(201);
      expect(
        (await post(montado, ator, { rota: '/titulos', chave: `${'x'.repeat(63)}-${randomUUID()}` }).send({}))
          .status,
      ).toBe(201);
    });
  });

  describe(`idempotencia (${nome}): repetição`, () => {
    it('mesma chave, rota, empresa e corpo → mesmo status e corpo, header idempotent-replayed, sem executar de novo', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      const primeira = await post(montado, ator, { rota: '/titulos', chave }).send({ valor: '10.00' });
      const segunda = await post(montado, ator, { rota: '/titulos', chave }).send({ valor: '10.00' });

      expect(primeira.status).toBe(201);
      expect(primeira.headers['idempotent-replayed']).toBeUndefined();
      expect(segunda.status).toBe(201);
      expect(segunda.body).toEqual(primeira.body);
      expect(segunda.headers['idempotent-replayed']).toBe('true');
      expect(montado.execucoes).toEqual({ titulos: 1 });
    });

    it('resposta 4xx (422 de regra) também fica guardada e é repetida', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      const primeira = await post(montado, ator, { rota: '/regra', chave }).send({ valor: '1.00' });
      const segunda = await post(montado, ator, { rota: '/regra', chave }).send({ valor: '1.00' });

      expect(primeira.status).toBe(422);
      expect(segunda.status).toBe(422);
      expect(segunda.body).toEqual(primeira.body);
      expect(segunda.headers['idempotent-replayed']).toBe('true');
      expect(montado.execucoes).toEqual({ regra: 1 });
    });

    it('a mesma chave de outro usuário é independente (executa e não recebe a resposta alheia)', async () => {
      const montado = montar();
      const chave = novaChave();

      await post(montado, novoAtor(), { rota: '/titulos', chave }).send({ valor: '10.00' });
      const outro = await post(montado, novoAtor(), { rota: '/titulos', chave }).send({ valor: '10.00' });

      expect(outro.status).toBe(201);
      expect(outro.headers['idempotent-replayed']).toBeUndefined();
      expect(montado.execucoes).toEqual({ titulos: 2 });
    });
  });

  describe(`idempotencia (${nome}): conflito`, () => {
    it('mesma chave com corpo diferente → 409 idempotencia_conflito, sem executar', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      await post(montado, ator, { rota: '/titulos', chave }).send({ valor: '10.00' });
      const resposta = await post(montado, ator, { rota: '/titulos', chave }).send({ valor: '10.01' });

      expect(resposta.status).toBe(409);
      expect(resposta.body).toMatchObject({ erro: { codigo: 'idempotencia_conflito' } });
      expect(montado.execucoes).toEqual({ titulos: 1 });
    });

    it('mesma chave e corpo em outra rota → 409 idempotencia_conflito', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      await post(montado, ator, { rota: '/titulos', chave }).send({ valor: '10.00' });
      const resposta = await post(montado, ator, { rota: '/outra', chave }).send({ valor: '10.00' });

      expect(resposta.status).toBe(409);
      expect(resposta.body).toMatchObject({ erro: { codigo: 'idempotencia_conflito' } });
      expect(montado.execucoes).toEqual({ titulos: 1 });
    });

    it('mesmo usuário e chave em outra empresa → 409, nunca a resposta guardada da primeira', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      const primeira = await post(montado, ator, { rota: '/titulos', chave }).send({ valor: '10.00' });
      const outraEmpresa = { ...ator, organizacaoId: randomUUID() };
      const resposta = await post(montado, outraEmpresa, { rota: '/titulos', chave }).send({
        valor: '10.00',
      });

      expect(resposta.status).toBe(409);
      expect(resposta.body).toMatchObject({ erro: { codigo: 'idempotencia_conflito' } });
      expect(resposta.headers['idempotent-replayed']).toBeUndefined();
      expect(resposta.body).not.toEqual(primeira.body);
      expect(JSON.stringify(resposta.body)).not.toContain('execucao');
      expect(montado.execucoes).toEqual({ titulos: 1 });
    });

    it('primeira ainda em curso → 409 requisicao_em_andamento; depois de concluída, a repetição devolve a resposta', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      const primeira = post(montado, ator, { rota: '/lenta', chave })
        .send({})
        .then((r) => r);
      await vi.waitFor(() => {
        expect(montado.execucoes.lenta).toBe(1);
      });
      const durante = await post(montado, ator, { rota: '/lenta', chave }).send({});
      montado.liberarLenta();
      const concluida = await primeira;
      const depois = await post(montado, ator, { rota: '/lenta', chave }).send({});

      expect(durante.status).toBe(409);
      expect(durante.body).toMatchObject({ erro: { codigo: 'requisicao_em_andamento' } });
      expect(concluida.status).toBe(201);
      expect(depois.status).toBe(201);
      expect(depois.headers['idempotent-replayed']).toBe('true');
      expect(montado.execucoes).toEqual({ lenta: 1 });
    });
  });

  describe(`idempotencia (${nome}): erro do servidor libera a chave`, () => {
    it('resposta 500 não fica guardada: a repetição executa de novo', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      const primeira = await post(montado, ator, { rota: '/falha', chave }).send({});
      const segunda = await post(montado, ator, { rota: '/falha', chave }).send({});

      expect(primeira.status).toBe(500);
      expect(segunda.status).toBe(500);
      expect(segunda.headers['idempotent-replayed']).toBeUndefined();
      expect(montado.execucoes).toEqual({ falha: 2 });
    });

    it('erro lançado (500 do tratador) também libera a chave e vai ao rastreador', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      await post(montado, ator, { rota: '/quebra', chave }).send({});
      const segunda = await post(montado, ator, { rota: '/quebra', chave }).send({});

      expect(segunda.status).toBe(500);
      expect(segunda.headers['idempotent-replayed']).toBeUndefined();
      expect(montado.execucoes).toEqual({ quebra: 2 });
      expect(montado.rastreador.erros).toHaveLength(2);
    });
  });

  describe(`idempotencia (${nome}): empresa ativa`, () => {
    it('rota de empresa sem empresa ativa → 403 sem_organizacao_ativa (antes de validar a chave)', async () => {
      const montado = montar();
      const semEmpresa = { usuarioId: randomUUID(), organizacaoId: null };

      const comChave = await post(montado, semEmpresa, { rota: '/titulos', chave: novaChave() }).send({});
      const semChave = await post(montado, semEmpresa, { rota: '/titulos', chave: null }).send({});

      expect(comChave.status).toBe(403);
      expect(comChave.body).toMatchObject({ erro: { codigo: 'sem_organizacao_ativa' } });
      expect(semChave.status).toBe(403);
      expect(montado.execucoes).toEqual({});
    });

    it('sem solicitante, 401 vem antes do 403', async () => {
      const resposta = await request(montar().app).post('/api/v1/titulos').send({});

      expect(resposta.status).toBe(401);
    });

    it('rota de identidade (exigeEmpresa: false) aceita sem empresa e repete pela chave do usuário', async () => {
      const montado = montar();
      const semEmpresa = { usuarioId: randomUUID(), organizacaoId: null };
      const chave = novaChave();

      const primeira = await post(montado, semEmpresa, { rota: '/identidade/senha', chave }).send({ a: 1 });
      const segunda = await post(montado, semEmpresa, { rota: '/identidade/senha', chave }).send({ a: 1 });

      expect(primeira.status).toBe(200);
      expect(segunda.status).toBe(200);
      expect(segunda.headers['idempotent-replayed']).toBe('true');
      expect(montado.execucoes).toEqual({ senha: 1 });
    });

    it('rota de identidade: a mesma chave com e sem empresa ativa → 409 (empresa entra no metodo_rota)', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      await post(montado, { ...ator, organizacaoId: null }, { rota: '/identidade/senha', chave }).send({});
      const resposta = await post(montado, ator, { rota: '/identidade/senha', chave }).send({});

      expect(resposta.status).toBe(409);
      expect(resposta.body).toMatchObject({ erro: { codigo: 'idempotencia_conflito' } });
    });
  });

  describe(`idempotencia (${nome}): hash canônico e URL completa`, () => {
    it('mesmo corpo com as chaves em outra ordem (em todos os níveis) → repetição, não conflito', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      await post(montado, ator, { rota: '/titulos', chave }).send({
        a: '1.00',
        b: { c: 1, d: [1, { e: 1, f: 2 }] },
      });
      const resposta = await post(montado, ator, { rota: '/titulos', chave }).send({
        b: { d: [1, { f: 2, e: 1 }], c: 1 },
        a: '1.00',
      });

      expect(resposta.status).toBe(201);
      expect(resposta.headers['idempotent-replayed']).toBe('true');
      expect(montado.execucoes).toEqual({ titulos: 1 });
    });

    it('a ordem dos itens de uma lista importa → conflito', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      await post(montado, ator, { rota: '/titulos', chave }).send({ itens: [1, 2] });
      const resposta = await post(montado, ator, { rota: '/titulos', chave }).send({ itens: [2, 1] });

      expect(resposta.status).toBe(409);
      expect(resposta.body).toMatchObject({ erro: { codigo: 'idempotencia_conflito' } });
    });

    it('a query string entra na comparação: mesma query repete, outra query → conflito', async () => {
      const montado = montar();
      const ator = novoAtor();
      const chave = novaChave();

      await post(montado, ator, { rota: '/titulos?forcar=1', chave }).send({});
      const mesma = await post(montado, ator, { rota: '/titulos?forcar=1', chave }).send({});
      const outra = await post(montado, ator, { rota: '/titulos?forcar=2', chave }).send({});

      expect(mesma.headers['idempotent-replayed']).toBe('true');
      expect(outra.status).toBe(409);
      expect(montado.execucoes).toEqual({ titulos: 1 });
    });
  });
}
