// S1.9 · suíte de acesso transversal (docs/03 S1.9, docs/04 P07): 401 sem sessão, 403 por papel e
// 404 entre empresas em TODA rota do contrato. As rotas vêm de `rotasDoContrato()`: rota nova entra
// sozinha. Os testes por módulo (ex.: equipe/acesso.int.test.ts) cobrem os detalhes de cada um.
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAPEIS, type Papel } from '../../domain/permissoes/catalogo.js';
import { TokenOpaco } from '../../infra/seguranca/token-opaco.js';
import {
  criarEmpresa,
  encerrarTudo,
  entrar,
  erroDe,
  erroSemRequestId,
  novaApp,
  sair,
  type SessaoWeb,
} from '../../modules/auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../modules/auth/__tests__/cenario-de-senha.js';
import { cenario, criarMembro } from '../../modules/equipe/__tests__/cenario-de-equipe.js';
import { fornecedorPara } from './fornecedores-de-recurso.js';
import { chamar, chavesDoCorpo, matrizDePapeis, rotasDoContrato } from './matriz-de-acesso.js';

afterAll(encerrarTudo);

const ROTAS = rotasDoContrato();
const AUTENTICADAS = ROTAS.filter((rota) => rota.autenticada);
const PUBLICAS = ROTAS.filter((rota) => !rota.autenticada);
const CASOS = matrizDePapeis(ROTAS);
const NEGADOS = CASOS.filter((caso) => !caso.permitido);
const PERMITIDOS = CASOS.filter((caso) => caso.permitido);
const COM_ID = ROTAS.filter((rota) => rota.autenticada && rota.parametrosDeCaminho.length > 0);

function credenciaisDe(sessao: SessaoWeb): { sid: string; csrf: string } {
  return { sid: sessao.sid, csrf: sessao.csrf };
}

describe('S1.9 · 401 em toda rota autenticada do contrato', () => {
  let app: Express;
  let encerrada: SessaoWeb;

  beforeAll(async () => {
    app = novaApp();
    const { sessao } = await cenario(app);
    encerrada = sessao;
    const saida = await sair(app, sessao, novaChave('acesso'));
    if (saida.status !== 200) throw new Error(`logout falhou: ${String(saida.status)}`);
  });

  it('o contrato tem rotas autenticadas e públicas', () => {
    expect(AUTENTICADAS.length).toBeGreaterThan(0);
    expect(PUBLICAS.length).toBeGreaterThan(0);
  });

  it.each(AUTENTICADAS)('$nome sem cookie → 401 nao_autenticado, só o erro', async (rota) => {
    const resposta = await chamar(app, rota);
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('nao_autenticado');
    expect(chavesDoCorpo(resposta)).toEqual(['erro']);
  });

  it.each(AUTENTICADAS)('$nome com cookie fora do formato → 401 sessao_invalida', async (rota) => {
    const resposta = await chamar(app, rota, { credenciais: { sid: 'nao-e-um-token', csrf: 'x' } });
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('sessao_invalida');
    expect(chavesDoCorpo(resposta)).toEqual(['erro']);
  });

  it.each(AUTENTICADAS)('$nome com token bem formado e desconhecido → 401 sessao_invalida', async (rota) => {
    const { token } = TokenOpaco.gerar();
    const resposta = await chamar(app, rota, { credenciais: { sid: token, csrf: 'x' } });
    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('sessao_invalida');
  });

  it.each(AUTENTICADAS)(
    '$nome com a sessão encerrada no logout (CSRF certo) → 401 sessao_invalida',
    async (rota) => {
      const resposta = await chamar(app, rota, { credenciais: credenciaisDe(encerrada) });
      expect(resposta.status).toBe(401);
      expect(erroDe(resposta).codigo).toBe('sessao_invalida');
      expect(chavesDoCorpo(resposta)).toEqual(['erro']);
    },
  );

  it.each(PUBLICAS)('$nome (pública) sem cookie nunca responde 401 de sessão', async (rota) => {
    const resposta = await chamar(app, rota);
    expect(resposta.status).not.toBe(401);
  });
});

describe('S1.9 · 403 por papel em toda rota com x-permissao (catálogo de permissões)', () => {
  let app: Express;
  const sessoes = new Map<Papel, SessaoWeb>();

  beforeAll(async () => {
    app = novaApp();
    const empresa = await criarEmpresa({ nome: 'Matriz' });
    for (const papel of PAPEIS) {
      const membro = await criarMembro(empresa, { papel });
      sessoes.set(papel, await entrar(app, membro.email));
    }
  });

  function sessaoDo(papel: Papel): SessaoWeb {
    const sessao = sessoes.get(papel);
    if (sessao === undefined) throw new Error(`sem sessão para ${papel}`);
    return sessao;
  }

  it('há rotas com x-permissao e cada uma tem ao menos um papel que passa', () => {
    expect(CASOS.length).toBeGreaterThan(0);
    const comAlguem = new Set(PERMITIDOS.map((caso) => caso.nome));
    expect([...new Set(CASOS.map((caso) => caso.nome))].filter((nome) => !comAlguem.has(nome))).toEqual([]);
  });

  it.each(NEGADOS)('$papel em $nome → 403 sem_permissao, sem dado nenhum', async (caso) => {
    const resposta = await chamar(app, caso.rota, { credenciais: credenciaisDe(sessaoDo(caso.papel)) });
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'sem_permissao',
      detalhes: { permissao: caso.permissao },
    });
    expect(chavesDoCorpo(resposta)).toEqual(['erro']);
  });

  it.each(PERMITIDOS)('$papel em $nome → não recebe 403 sem_permissao', async (caso) => {
    const resposta = await chamar(app, caso.rota, { credenciais: credenciaisDe(sessaoDo(caso.papel)) });
    const codigo = resposta.status === 403 ? erroDe(resposta).codigo : null;
    expect(codigo).not.toBe('sem_permissao');
    expect([401, 403, 500]).not.toContain(resposta.status);
  });
});

describe('S1.9 · 404 entre empresas em toda rota com id de recurso', () => {
  it('o contrato tem rotas com parâmetro de caminho', () => {
    expect(COM_ID.length).toBeGreaterThan(0);
  });

  it.each(COM_ID)(
    '$nome com id de um recurso da empresa B, por admin de A → 404 e B intacta',
    async (rota) => {
      const fornecedor = fornecedorPara(rota);
      const app = novaApp();
      const { sessao } = await cenario(app);
      const recurso = await fornecedor.criar(await criarEmpresa({ nome: 'Empresa B' }));
      const antes = await recurso.retrato();
      const credenciais = credenciaisDe(sessao);
      const corpo = fornecedor.corpo ?? {};

      const resposta = await chamar(app, rota, { credenciais, parametros: recurso.parametros, corpo });

      expect(resposta.status).toBe(404);
      expect(erroDe(resposta).codigo).toBe('nao_encontrado');
      expect(chavesDoCorpo(resposta)).toEqual(['erro']);
      expect(await recurso.retrato()).toEqual(antes);
      const inexistente = await chamar(app, rota, { credenciais, corpo });
      expect(erroSemRequestId(resposta), 'igual a um id que não existe').toEqual(
        erroSemRequestId(inexistente),
      );
    },
  );
});
