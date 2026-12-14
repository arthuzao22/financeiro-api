// S1.7 · /equipe: acesso (docs/04 P07, D32 (g), (j)). Todas as rotas exigem `equipe.gerenciar`;
// as escritas, CSRF e Idempotency-Key. O `:id` é o do vínculo e só vale na empresa ativa.
import type { Express } from 'express';
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { criarEmpresa, encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import type { SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  alterar,
  cenario,
  contaPeloEmail,
  convidar,
  criarMembro,
  emailNovo,
  linhaDoVinculo,
  listar,
  type Metodo,
  reativar,
  requisicao,
  ROTA,
  suspender,
} from './cenario-de-equipe.js';

afterAll(encerrarTudo);

const SEM_GERENCIAR: readonly Papel[] = ['leitura', 'operador', 'financeiro', 'aprovador'];

interface Rota {
  readonly nome: string;
  readonly metodo: Metodo;
  readonly caminho: (id: string) => string;
  readonly corpo: object;
}

const ESCRITAS: readonly Rota[] = [
  {
    nome: 'POST /equipe/convites',
    metodo: 'post',
    caminho: () => '/convites',
    corpo: { email: 'x@teste.local', nome: 'X', papel: 'leitura' },
  },
  {
    nome: 'PATCH /equipe/:id',
    metodo: 'patch',
    caminho: (id) => `/${id}`,
    corpo: { versao: 1, papel: 'leitura' },
  },
  {
    nome: 'POST /equipe/:id/suspender',
    metodo: 'post',
    caminho: (id) => `/${id}/suspender`,
    corpo: { versao: 1 },
  },
  {
    nome: 'POST /equipe/:id/reativar',
    metodo: 'post',
    caminho: (id) => `/${id}/reativar`,
    corpo: { versao: 1 },
  },
];

const TODAS: readonly Rota[] = [
  { nome: 'GET /equipe', metodo: 'get', caminho: () => '', corpo: {} },
  ...ESCRITAS,
];

async function chamar(
  app: Express,
  rota: Rota,
  pedido: { sessao: SessaoWeb; id: string },
): Promise<Response> {
  const teste = requisicao(app, rota.metodo, `${ROTA}${rota.caminho(pedido.id)}`)
    .set('Cookie', `sid=${pedido.sessao.sid}`)
    .set('X-CSRF-Token', pedido.sessao.csrf);
  if (rota.metodo === 'get') return teste;
  return teste.set('Idempotency-Key', novaChave('equipe')).send(rota.corpo);
}

describe('/equipe: sem sessão', () => {
  it.each(TODAS)('$nome sem cookie → 401 nao_autenticado', async (rota) => {
    const id = '019b0000-0000-7000-8000-000000000001';
    const resposta = await requisicao(novaApp(), rota.metodo, `${ROTA}${rota.caminho(id)}`).send(rota.corpo);
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('nao_autenticado');
  });
});

describe('/equipe: equipe.gerenciar', () => {
  it.each(SEM_GERENCIAR)('%s sem extra → 403 sem_permissao nas 5 rotas, e nada muda', async (papel) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app, { papel });
    const alvo = await criarMembro(empresa, { status: 'suspenso' });

    for (const rota of TODAS) {
      const resposta = await chamar(app, rota, { sessao, id: alvo.vinculoId });
      expect(resposta.status, rota.nome).toBe(403);
      expect(erroDe(resposta).codigo, rota.nome).toBe('sem_permissao');
    }
    expect(await linhaDoVinculo(alvo.vinculoId)).toMatchObject({ status: 'suspenso', versao: 1 });
  });

  it('admin com equipe.gerenciar negada → 403 sem_permissao', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app, { negadas: ['equipe.gerenciar'] });
    const resposta = await listar(app, sessao);
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('sem_permissao');
  });

  it('financeiro com a extra equipe.gerenciar → 200 no GET', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app, { papel: 'financeiro', extras: ['equipe.gerenciar'] });
    expect((await listar(app, sessao)).status).toBe(200);
  });
});

describe('/equipe: CSRF e Idempotency-Key nas escritas', () => {
  it.each(ESCRITAS)('$nome sem X-CSRF-Token → 403 csrf_invalido', async (rota) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa);

    const resposta = await requisicao(app, rota.metodo, `${ROTA}${rota.caminho(alvo.vinculoId)}`)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('Idempotency-Key', novaChave('equipe'))
      .send(rota.corpo);

    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('csrf_invalido');
    expect((await linhaDoVinculo(alvo.vinculoId)).versao).toBe(1);
  });

  it.each(ESCRITAS)('$nome sem Idempotency-Key → 400 idempotency_key_obrigatoria', async (rota) => {
    const app = novaApp();
    const { empresa, sessao } = await cenario(app);
    const alvo = await criarMembro(empresa);

    const resposta = await requisicao(app, rota.metodo, `${ROTA}${rota.caminho(alvo.vinculoId)}`)
      .set('Cookie', `sid=${sessao.sid}`)
      .set('X-CSRF-Token', sessao.csrf)
      .send(rota.corpo);

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).codigo).toBe('idempotency_key_obrigatoria');
    expect((await linhaDoVinculo(alvo.vinculoId)).versao).toBe(1);
  });
});

describe('/equipe/:id: isolamento e formato', () => {
  it('vínculo de outra empresa → 404 no PATCH, no suspender e no reativar; o vínculo de B não muda', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const b = await criarEmpresa({ nome: 'Outra' });
    const ativoDeB = await criarMembro(b, { status: 'ativo' });
    const suspensoDeB = await criarMembro(b, { status: 'suspenso' });

    const respostas = [
      await alterar(app, ativoDeB.vinculoId, { sessao, corpo: { versao: 1, papel: 'leitura' } }),
      await suspender(app, ativoDeB.vinculoId, { sessao, corpo: { versao: 1 } }),
      await reativar(app, suspensoDeB.vinculoId, { sessao, corpo: { versao: 1 } }),
    ];

    for (const resposta of respostas) {
      expect(resposta.status).toBe(404);
      expect(erroDe(resposta).codigo).toBe('nao_encontrado');
    }
    expect(await linhaDoVinculo(ativoDeB.vinculoId)).toMatchObject({
      papel: 'operador',
      status: 'ativo',
      versao: 1,
    });
    expect(await linhaDoVinculo(suspensoDeB.vinculoId)).toMatchObject({ status: 'suspenso', versao: 1 });
  });

  it('id inexistente → 404 nao_encontrado', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const resposta = await suspender(app, '019b0000-0000-7000-8000-0000000000ff', {
      sessao,
      corpo: { versao: 1 },
    });
    expect(resposta.status).toBe(404);
  });

  it.each(['nao-e-uuid', '123'])(':id "%s" → 400 validacao no PATCH, suspender e reativar', async (id) => {
    const app = novaApp();
    const { sessao } = await cenario(app);
    const respostas = [
      await alterar(app, id, { sessao, corpo: { versao: 1, papel: 'leitura' } }),
      await suspender(app, id, { sessao, corpo: { versao: 1 } }),
      await reativar(app, id, { sessao, corpo: { versao: 1 } }),
    ];
    for (const resposta of respostas) {
      expect(resposta.status).toBe(400);
      expect(erroDe(resposta).codigo).toBe('validacao');
    }
  });

  it('convite recusado por permissão não cria conta nem vínculo', async () => {
    const app = novaApp();
    const { sessao } = await cenario(app, { papel: 'leitura' });
    const email = emailNovo();
    const resposta = await convidar(app, { sessao, corpo: { email, nome: 'X', papel: 'leitura' } });
    expect(resposta.status).toBe(403);
    expect(await contaPeloEmail(email)).toBeNull();
  });
});
