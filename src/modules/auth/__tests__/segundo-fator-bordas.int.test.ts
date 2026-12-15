// S2.4a · 2FA do admin da plataforma (P-19, D35 b, D36): cenários de borda do QA. Replay do TOTP,
// uso único e corrida do código de recuperação, rate limit, sessão × confirmação, CSRF,
// ausência de idempotência, vazamento do segredo, corpo inválido, reset pelo operador e usuário não admin.
// O rate limit é em memória (sem REDIS_URL), por usuário e por app: cada teste cria o próprio
// usuário e conta no máximo 5 chamadas às rotas de código por usuário (ou usa `novaApp`).
import { spawnSync } from 'node:child_process';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { montarScriptDeReset } from '../../../composicao/segundo-fator.js';
import { Env } from '../../../config/env.js';
import { ler as lerOrganizacao } from '../../organizacoes/__tests__/cenario-de-organizacao.js';
import { criarAdmin, encerrarDono } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import {
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  lerMe,
  novaApp,
  PREFIXO,
  sair,
  SEGREDO_COOKIE,
  sessoesDo,
  trocar,
  vincular,
} from './cenario-de-auth.js';
import {
  adminCadastrado,
  type Cadastrado,
  auditoriasCom,
  auditoriasDoUsuario,
  Cadastro,
  cadastrar,
  Codigos,
  codigoNoPasso,
  idempotenciaDo,
  lerSituacao,
  linhaDoSegundoFator,
  novaChave2fa,
  planos,
  postar,
  situacao,
  totp,
  Verificado,
  verificar,
} from './cenario-de-segundo-fator.js';

let app: Express;

beforeAll(() => {
  app = novaApp();
});

afterAll(async () => {
  await encerrarDono();
  await encerrarTudo();
});

describe('S2.4a · replay e uso único', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  it('D36: o mesmo TOTP aceito numa sessão é recusado (422) em outra sessão do mesmo usuário', async () => {
    const admin = await adminCadastrado(app);
    const codigo = codigoNoPasso(admin.segredo, admin.passo + 1);
    const primeira = await entrar(app, admin.email);
    const segunda = await entrar(app, admin.email);

    expect((await verificar(app, primeira, { corpo: { codigo } })).status).toBe(200);
    const replay = await verificar(app, segunda, { corpo: { codigo } });

    expect(replay.status).toBe(422);
    expect(erroDe(replay).codigo).toBe('codigo_invalido');
    expect(erroDe(await planos(app, segunda)).codigo).toBe('segundo_fator_exigido');
    expect((await planos(app, primeira)).status).toBe(200);
  });

  it('D36: TOTP de um passo anterior ao último aceito também é recusado (anti-replay por passo)', async () => {
    const admin = await adminCadastrado(app);
    const sessao = await entrar(app, admin.email);
    expect(
      (await verificar(app, sessao, { corpo: { codigo: codigoNoPasso(admin.segredo, admin.passo + 1) } }))
        .status,
    ).toBe(200);
    const outra = await entrar(app, admin.email);
    const anterior = await verificar(app, outra, {
      corpo: { codigo: codigoNoPasso(admin.segredo, admin.passo) },
    });
    expect(anterior.status).toBe(422);
  });

  it('D36: código de recuperação usado duas vezes → a segunda 422; codigosRestantes cai só uma vez', async () => {
    const admin = await adminCadastrado(app);
    const [codigo = ''] = admin.codigos;
    const primeira = await entrar(app, admin.email);
    const segunda = await entrar(app, admin.email);

    const usado = await verificar(app, primeira, { corpo: { codigoRecuperacao: codigo } });
    expect(Verificado.parse(usado.body).dados.codigosRestantes).toBe(9);
    const repetido = await verificar(app, segunda, { corpo: { codigoRecuperacao: codigo } });

    expect(repetido.status).toBe(422);
    expect(erroDe(repetido).codigo).toBe('codigo_invalido');
    expect((await situacao(app, segunda)).codigosRestantes).toBe(9);
    const [, outro = ''] = admin.codigos;
    const seguinte = await verificar(app, segunda, { corpo: { codigoRecuperacao: outro } });
    expect(Verificado.parse(seguinte.body).dados.codigosRestantes).toBe(8);
    expect(await auditoriasCom(admin.id, 'auth.segundo_fator.recuperacao_usada')).toHaveLength(2);
  });

  it('D36: código de recuperação com hífen, espaço ou maiúsculas é o mesmo código (uso único vale para todos)', async () => {
    const admin = await adminCadastrado(app);
    const [codigo = ''] = admin.codigos;
    const sessao = await entrar(app, admin.email);
    expect(
      (await verificar(app, sessao, { corpo: { codigoRecuperacao: codigo.replace('-', '') } })).status,
    ).toBe(200);
    const outra = await entrar(app, admin.email);
    const variante = codigo.toUpperCase().replace('-', ' ');
    expect((await verificar(app, outra, { corpo: { codigoRecuperacao: variante } })).status).toBe(422);
  });
});

describe('S2.4a · concorrência', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  it('D36: duas verificações simultâneas com o mesmo código de recuperação → só uma consome', async () => {
    const admin = await adminCadastrado(app);
    const [codigo = ''] = admin.codigos;
    const sessoes = await Promise.all([entrar(app, admin.email), entrar(app, admin.email)]);

    const respostas = await Promise.all(
      sessoes.map(async (sessao) => verificar(app, sessao, { corpo: { codigoRecuperacao: codigo } })),
    );

    expect(respostas.map((resposta) => resposta.status).sort()).toEqual([200, 422]);
    expect((await linhaDoSegundoFator(admin.id))?.codigosRecuperacaoHash).toHaveLength(9);
    expect(await auditoriasCom(admin.id, 'auth.segundo_fator.recuperacao_usada')).toHaveLength(1);
    const confirmadas = await Promise.all(sessoes.map(async (sessao) => (await planos(app, sessao)).status));
    expect(confirmadas.sort()).toEqual([200, 403]);
  });

  it('D36: duas verificações simultâneas com o mesmo TOTP → só uma confirma a sessão', async () => {
    const admin = await adminCadastrado(app);
    const codigo = codigoNoPasso(admin.segredo, admin.passo + 1);
    const sessoes = await Promise.all([entrar(app, admin.email), entrar(app, admin.email)]);

    const respostas = await Promise.all(
      sessoes.map(async (sessao) => verificar(app, sessao, { corpo: { codigo } })),
    );

    expect(respostas.map((resposta) => resposta.status).sort()).toEqual([200, 422]);
    expect(await auditoriasCom(admin.id, 'auth.segundo_fator.verificado')).toHaveLength(1);
  });
});

describe('S2.4a · rate limit (5 a cada 15 min por usuário)', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  it('6ª tentativa → 429 limite_excedido; as 5 falhas ficam auditadas e a 6ª não chega ao service', async () => {
    const isolado = novaApp();
    const admin = await adminCadastrado(isolado);
    const sessao = await entrar(isolado, admin.email);
    const falhasAntes = (await auditoriasCom(admin.id, 'auth.segundo_fator.falha')).length;

    const status: number[] = [];
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      status.push((await verificar(isolado, sessao, { corpo: { codigo: '000000' } })).status);
    }
    const sexta = await verificar(isolado, sessao, {
      corpo: { codigo: codigoNoPasso(admin.segredo, admin.passo + 1) },
    });

    // A confirmação do cadastro já gastou 1 das 5: a 5ª chamada aqui é a 6ª do usuário.
    expect(status).toEqual([422, 422, 422, 422, 429]);
    expect(sexta.status).toBe(429);
    expect(erroDe(sexta).codigo).toBe('limite_excedido');
    const falhas = await auditoriasCom(admin.id, 'auth.segundo_fator.falha');
    expect(falhas.length - falhasAntes).toBe(4);
    expect(JSON.stringify(falhas)).toContain('verificar');
    expect(erroDe(await planos(isolado, sessao)).codigo).toBe('segundo_fator_exigido');
  });

  it('o balde soma confirmar, verificar e regenerar; outro usuário não é afetado', async () => {
    const isolado = novaApp();
    const admin = await adminCadastrado(isolado); // 1: confirmar
    const errado = { codigo: '000000' };
    expect((await postar(isolado, admin.sessao, '/codigos-de-recuperacao').send(errado)).status).toBe(422); // 2
    expect((await verificar(isolado, admin.sessao, { corpo: errado })).status).toBe(422); // 3
    expect((await postar(isolado, admin.sessao, '/codigos-de-recuperacao').send(errado)).status).toBe(422); // 4
    expect((await verificar(isolado, admin.sessao, { corpo: errado })).status).toBe(422); // 5
    const sexta = await postar(isolado, admin.sessao, '/codigos-de-recuperacao').send(errado);
    expect(sexta.status).toBe(429);

    const outro = await adminCadastrado(isolado);
    const valido = { codigo: codigoNoPasso(outro.segredo, outro.passo + 1) };
    expect((await postar(isolado, outro.sessao, '/codigos-de-recuperacao').send(valido)).status).toBe(200);
  });

  it('GET e /cadastro não entram no balde', async () => {
    const isolado = novaApp();
    const admin = await criarAdmin();
    const sessao = await entrar(isolado, admin.email);
    for (let vez = 0; vez < 6; vez++) {
      expect((await lerSituacao(isolado, sessao)).status).toBe(200);
      expect((await postar(isolado, sessao, '/cadastro').send({})).status).toBe(200);
    }
    const { segredo } = Cadastro.parse((await postar(isolado, sessao, '/cadastro').send({})).body).dados;
    const codigo = codigoNoPasso(segredo, totp.passoEm(new Date()));
    expect((await postar(isolado, sessao, '/cadastro/confirmar').send({ codigo })).status).toBe(200);
  });
});

describe('S2.4a · confirmação é da sessão', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  it('confirmada numa sessão não vale para outra do mesmo usuário → 403 segundo_fator_exigido', async () => {
    const admin = await adminCadastrado(app);
    const outra = await entrar(app, admin.email);

    expect((await planos(app, admin.sessao)).status).toBe(200);
    const recusa = await planos(app, outra);
    expect(recusa.status).toBe(403);
    expect(erroDe(recusa).codigo).toBe('segundo_fator_exigido');
    expect(await situacao(app, outra)).toMatchObject({ cadastrado: true, sessaoConfirmada: false });
  });

  it('trocar de empresa ativa preserva a confirmação; logout + login exige verificar de novo', async () => {
    const admin = await criarAdmin();
    const [empresaA, empresaB] = await Promise.all([criarEmpresa(), criarEmpresa()]);
    await vincular(empresaA, admin.id);
    await vincular(empresaB, admin.id);
    const cadastrado = await cadastrar(app, admin);
    const { sessao } = cadastrado;

    expect((await trocar(app, sessao, empresaB)).status).toBe(200);
    expect((await planos(app, sessao)).status).toBe(200);
    expect((await trocar(app, sessao, empresaA)).status).toBe(200);
    expect((await planos(app, sessao)).status).toBe(200);

    expect((await sair(app, sessao, novaChave2fa())).status).toBe(200);
    expect((await lerMe(app, sessao.sid)).status).toBe(401);
    const nova = await entrar(app, admin.email);
    expect(erroDe(await planos(app, nova)).codigo).toBe('segundo_fator_exigido');
    const verificado = await verificar(app, nova, {
      corpo: { codigo: codigoNoPasso(cadastrado.segredo, cadastrado.passo + 1) },
    });
    expect(verificado.status).toBe(200);
    expect((await planos(app, nova)).status).toBe(200);
  });

  it('admin com cadastro iniciado e não confirmado → 403 segundo_fator_nao_cadastrado; verificar 409', async () => {
    const admin = await criarAdmin();
    const sessao = await entrar(app, admin.email);
    expect((await postar(app, sessao, '/cadastro').send({})).status).toBe(200);

    expect(await situacao(app, sessao)).toEqual({
      cadastrado: false,
      ativadoEm: null,
      codigosRestantes: 0,
      sessaoConfirmada: false,
    });
    const recusa = await planos(app, sessao);
    expect(recusa.status).toBe(403);
    expect(erroDe(recusa).codigo).toBe('segundo_fator_nao_cadastrado');
    const verificacao = await verificar(app, sessao, { corpo: { codigo: '123456' } });
    expect(verificacao.status).toBe(409);
    expect(erroDe(verificacao).codigo).toBe('segundo_fator_nao_cadastrado');
    const regenerar = await postar(app, sessao, '/codigos-de-recuperacao').send({ codigo: '123456' });
    expect(erroDe(regenerar).codigo).toBe('segundo_fator_nao_cadastrado');
  });

  it('novo /cadastro com um pendente troca o segredo: o código do segredo anterior não confirma', async () => {
    const admin = await criarAdmin();
    const sessao = await entrar(app, admin.email);
    const antigo = Cadastro.parse((await postar(app, sessao, '/cadastro').send({})).body).dados.segredo;
    const novo = Cadastro.parse((await postar(app, sessao, '/cadastro').send({})).body).dados.segredo;
    expect(novo).not.toBe(antigo);
    const passo = totp.passoEm(new Date());

    const comAntigo = await postar(app, sessao, '/cadastro/confirmar').send({
      codigo: codigoNoPasso(antigo, passo),
    });
    expect(comAntigo.status).toBe(422);
    const comNovo = await postar(app, sessao, '/cadastro/confirmar').send({
      codigo: codigoNoPasso(novo, passo),
    });
    expect(comNovo.status).toBe(200);
  });
});

describe('S2.4a · CSRF', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  const ROTAS_POST = [
    { caminho: '/cadastro', corpo: {} },
    { caminho: '/cadastro/confirmar', corpo: { codigo: '123456' } },
    { caminho: '/verificar', corpo: { codigo: '123456' } },
    { caminho: '/codigos-de-recuperacao', corpo: { codigo: '123456' } },
  ] as const;

  it.each(ROTAS_POST)(
    'POST $caminho sem X-CSRF-Token → 403 csrf_invalido, sem efeito',
    async ({ caminho, corpo }) => {
      const admin = await criarAdmin();
      const sessao = await entrar(app, admin.email);
      const resposta = await request(app)
        .post(`${PREFIXO}/segundo-fator${caminho}`)
        .set('Cookie', `sid=${sessao.sid}`)
        .send(corpo);
      expect(resposta.status).toBe(403);
      expect(erroDe(resposta).codigo).toBe('csrf_invalido');
      expect(await linhaDoSegundoFator(admin.id)).toBeNull();
    },
  );

  it('token CSRF de outra sessão → 403 csrf_invalido', async () => {
    const admin = await criarAdmin();
    const sessao = await entrar(app, admin.email);
    const outra = await entrar(app, admin.email);
    const resposta = await postar(app, { ...sessao, csrf: outra.csrf }, '/cadastro').send({});
    expect(resposta.status).toBe(403);
    expect(erroDe(resposta).codigo).toBe('csrf_invalido');
  });
});

describe('S2.4a · verificar sem idempotência (revisão de segurança)', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  it('verificar sem Idempotency-Key é aceito e nenhuma rota do 2FA grava em idempotencia', async () => {
    const admin = await adminCadastrado(app);
    await postar(app, admin.sessao, '/codigos-de-recuperacao').send({
      codigo: codigoNoPasso(admin.segredo, admin.passo + 1),
    });
    const sessao = await entrar(app, admin.email);
    const sem = await postar(app, sessao, '/verificar').send({ codigo: '000000' });
    expect(sem.status).toBe(422);
    const recuperacao = await verificar(app, sessao, {
      corpo: { codigoRecuperacao: admin.codigos[0] ?? '' },
    });
    expect(recuperacao.status).toBe(422);

    expect(await idempotenciaDo(admin.id)).toEqual([]);
  });

  it('o mesmo corpo repetido na mesma sessão não é replay: o TOTP já aceito dá 422 na segunda vez', async () => {
    const admin = await adminCadastrado(app);
    const sessao = await entrar(app, admin.email);
    const corpo = { codigo: codigoNoPasso(admin.segredo, admin.passo + 1) };

    const primeira = await verificar(app, sessao, { corpo });
    const segunda = await verificar(app, sessao, { corpo });

    expect(primeira.status).toBe(200);
    expect(segunda.status).toBe(422);
    expect(segunda.headers['idempotent-replayed']).toBeUndefined();
    expect(await auditoriasCom(admin.id, 'auth.segundo_fator.verificado')).toHaveLength(1);
    expect(await auditoriasCom(admin.id, 'auth.segundo_fator.falha')).toHaveLength(1);
    expect((await planos(app, sessao)).status).toBe(200);
  });
});

/** Segredo (claro e cifrado), códigos em claro e os hashes gravados: nada disso pode vazar. */
async function valoresProibidos(admin: Cadastrado, extras: readonly string[]): Promise<string[]> {
  const linha = await linhaDoSegundoFator(admin.id);
  const gravados = linha === null ? [] : [linha.segredoCifrado, ...linha.codigosRecuperacaoHash];
  return [admin.segredo, ...admin.codigos, ...extras, ...gravados].filter((valor) => valor !== '');
}

describe('S2.4a · o segredo e os códigos nunca aparecem', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  it('nem no GET, nem na tabela de idempotência, nem na auditoria (antes/depois)', async () => {
    const admin = await adminCadastrado(app);
    const hashesAntigos = (await linhaDoSegundoFator(admin.id))?.codigosRecuperacaoHash ?? [];
    const regenerados = await postar(app, admin.sessao, '/codigos-de-recuperacao').send({
      codigo: codigoNoPasso(admin.segredo, admin.passo + 1),
    });
    const novos = Codigos.parse(regenerados.body).dados.codigosRecuperacao;
    const sessao = await entrar(app, admin.email);
    const [usado = ''] = novos;
    expect((await verificar(app, sessao, { corpo: { codigoRecuperacao: usado } })).status).toBe(200);
    expect((await verificar(app, sessao, { corpo: { codigo: '000000' } })).status).toBe(422);

    const proibidos = await valoresProibidos(admin, [...novos, ...hashesAntigos]);
    const textos = {
      get: JSON.stringify((await lerSituacao(app, sessao)).body),
      idempotencia: JSON.stringify(await idempotenciaDo(admin.id)),
      auditoria: JSON.stringify(await auditoriasDoUsuario(admin.id)),
    };
    for (const [onde, texto] of Object.entries(textos)) {
      expect(
        proibidos.filter((valor) => texto.includes(valor)),
        onde,
      ).toEqual([]);
    }
  });

  it('a auditoria grava a ação e só os campos esperados no antes/depois', async () => {
    const admin = await adminCadastrado(app);
    const sessao = await entrar(app, admin.email);
    await verificar(app, sessao, { corpo: { codigoRecuperacao: admin.codigos[0] ?? '' } });
    await verificar(app, sessao, { corpo: { codigo: '000000' } });

    const porAcao = Object.fromEntries(
      (await auditoriasDoUsuario(admin.id))
        .filter((linha) => linha.acao.startsWith('auth.segundo_fator.'))
        .map((linha) => [linha.acao, { antes: linha.antes, depois: linha.depois }]),
    );
    expect(porAcao).toEqual({
      'auth.segundo_fator.cadastrado': { antes: null, depois: null },
      'auth.segundo_fator.recuperacao_usada': { antes: null, depois: { codigosRestantes: 9 } },
      'auth.segundo_fator.verificado': { antes: null, depois: { metodo: 'recuperacao' } },
      'auth.segundo_fator.falha': { antes: null, depois: { operacao: 'verificar', metodo: 'totp' } },
    });
  });
});

describe('S2.4a · corpo inválido → 400', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  const INVALIDOS_DO_VERIFICAR = [
    { nome: 'os dois campos', corpo: { codigo: '123456', codigoRecuperacao: 'abcde-fghjk' } },
    { nome: 'nenhum campo', corpo: {} },
    { nome: 'código com 5 dígitos', corpo: { codigo: '12345' } },
    { nome: 'código com 7 dígitos', corpo: { codigo: '1234567' } },
    { nome: 'campo extra', corpo: { codigo: '123456', lembrar: true } },
    { nome: 'código com letras', corpo: { codigo: '12a456' } },
    { nome: 'código numérico (não string)', corpo: { codigo: 123456 } },
    { nome: 'recuperação vazia', corpo: { codigoRecuperacao: '' } },
    { nome: 'recuperação longa demais', corpo: { codigoRecuperacao: 'a'.repeat(21) } },
  ] as const;

  it.each(INVALIDOS_DO_VERIFICAR)(
    'verificar: $nome → 400 validacao, sem auditoria de falha',
    async ({ corpo }) => {
      const admin = await adminCadastrado(app);
      const resposta = await verificar(app, admin.sessao, { corpo });
      expect(resposta.status).toBe(400);
      expect(await auditoriasCom(admin.id, 'auth.segundo_fator.falha')).toHaveLength(0);
    },
  );

  const INVALIDOS_DO_CODIGO = [
    { nome: '5 dígitos', corpo: { codigo: '12345' } },
    { nome: '7 dígitos', corpo: { codigo: '1234567' } },
    { nome: 'campo extra', corpo: { codigo: '123456', extra: 'x' } },
    { nome: 'codigoRecuperacao no lugar do TOTP', corpo: { codigoRecuperacao: 'abcde-fghjk' } },
  ] as const;

  it.each(INVALIDOS_DO_CODIGO)('confirmar e regenerar: $nome → 400', async ({ corpo }) => {
    const pendente = await criarAdmin();
    const sessao = await entrar(app, pendente.email);
    await postar(app, sessao, '/cadastro').send({});
    expect((await postar(app, sessao, '/cadastro/confirmar').send(corpo)).status).toBe(400);
    const admin = await adminCadastrado(app);
    expect((await postar(app, admin.sessao, '/codigos-de-recuperacao').send(corpo)).status).toBe(400);
    expect((await situacao(app, admin.sessao)).codigosRestantes).toBe(10);
  });

  it('/cadastro ignora o corpo: um segredo enviado pelo cliente nunca é usado', async () => {
    const admin = await criarAdmin();
    const sessao = await entrar(app, admin.email);
    const resposta = await postar(app, sessao, '/cadastro').send({ segredo: 'JBSWY3DPEHPK3PXP' });
    expect(resposta.status).toBe(200);
    expect(Cadastro.parse(resposta.body).dados.segredo).not.toBe('JBSWY3DPEHPK3PXP');
  });
});

describe('S2.4a · reset pelo operador', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  const env = Env.carregar({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    LOG_LEVEL: 'silent',
    COOKIE_SEGREDO: SEGREDO_COOKIE,
  });

  it('D36: segredo muda, sessões revogadas, cadastro e códigos antigos deixam de valer, auditoria gravada', async () => {
    const admin = await adminCadastrado(app);
    const outra = await entrar(app, admin.email);
    const antes = await linhaDoSegundoFator(admin.id);
    const script = montarScriptDeReset(env);
    try {
      expect(await script.reset.resetar(admin.email)).toEqual({ resultado: 'resetado', sessoesRevogadas: 2 });
    } finally {
      await script.encerrar();
    }

    const depois = await linhaDoSegundoFator(admin.id);
    expect(depois?.segredoCifrado).not.toBe(antes?.segredoCifrado);
    expect(depois).toMatchObject({ ativadoEm: null, codigosRecuperacaoHash: [] });
    expect(depois?.ultimoPasso).toBe(antes?.ultimoPasso);
    expect((await sessoesDo(admin.id)).every((sessao) => sessao.revogadaEm !== null)).toBe(true);
    expect((await lerMe(app, outra.sid)).status).toBe(401);
    const resetes = await auditoriasCom(admin.id, 'auth.segundo_fator.resetado');
    expect(resetes).toHaveLength(1);
    expect(resetes[0]).toMatchObject({ depois: { sessoesRevogadas: 2 } });
    const segredoAntigo = JSON.stringify(await auditoriasDoUsuario(admin.id));
    expect(segredoAntigo).not.toContain(admin.segredo);
  });

  it('D36: depois do reset, o próximo acesso exige cadastro novo; recuperação antiga não vale', async () => {
    const admin = await adminCadastrado(app);
    const script = montarScriptDeReset(env);
    try {
      await script.reset.resetar(admin.email);
    } finally {
      await script.encerrar();
    }
    const sessao = await entrar(app, admin.email);
    expect(erroDe(await planos(app, sessao)).codigo).toBe('segundo_fator_nao_cadastrado');
    const recuperacao = await verificar(app, sessao, {
      corpo: { codigoRecuperacao: admin.codigos[0] ?? '' },
    });
    expect(erroDe(recuperacao).codigo).toBe('segundo_fator_nao_cadastrado');

    const { segredo } = Cadastro.parse((await postar(app, sessao, '/cadastro').send({})).body).dados;
    expect(segredo).not.toBe(admin.segredo);
    const passo = admin.passo + 1;
    const comAntigo = await postar(app, sessao, '/cadastro/confirmar').send({
      codigo: codigoNoPasso(admin.segredo, passo),
    });
    expect(comAntigo.status).toBe(422);
    const comNovo = await postar(app, sessao, '/cadastro/confirmar').send({
      codigo: codigoNoPasso(segredo, passo),
    });
    expect(comNovo.status).toBe(200);
    expect((await planos(app, sessao)).status).toBe(200);
  });

  it('script sem --confirmar não age (sai com 1 e o 2FA continua ativo)', () => {
    return resetPeloProcesso([], 'Reset recusado');
  });

  it('script com --confirmar e sem e-mail também recusa', () => {
    const resultado = rodarScript(['--confirmar']);
    expect(resultado.status).toBe(1);
    expect(resultado.stderr).toContain('Reset recusado');
  });

  it('script com <email> --confirmar reseta (prova que a recusa acima é pela flag)', () => {
    return resetPeloProcesso(['--confirmar'], '2FA resetado');
  });
});

function rodarScript(argumentos: readonly string[]): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const resultado = spawnSync(
    process.execPath,
    ['node_modules/tsx/dist/cli.mjs', 'src/resetar-segundo-fator.ts', ...argumentos],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: process.env.TEST_DATABASE_URL,
        LOG_LEVEL: 'silent',
        COOKIE_SEGREDO: SEGREDO_COOKIE,
      },
    },
  );
  return { status: resultado.status, stdout: resultado.stdout, stderr: resultado.stderr };
}

async function resetPeloProcesso(flags: readonly string[], mensagem: string): Promise<void> {
  const admin = await adminCadastrado(app);
  const resultado = rodarScript([admin.email, ...flags]);
  const ativo = (await linhaDoSegundoFator(admin.id))?.ativadoEm ?? null;
  if (flags.includes('--confirmar')) {
    expect(resultado.status, resultado.stderr).toBe(0);
    expect(resultado.stdout).toContain(mensagem);
    expect(ativo).toBeNull();
    return;
  }
  expect(resultado.status).toBe(1);
  expect(resultado.stderr).toContain(mensagem);
  expect(ativo).not.toBeNull();
  expect((await lerMe(app, admin.sessao.sid)).status).toBe(200);
}

describe('S2.4a · usuário não admin', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  it('cadastra, confirma e verifica o 2FA; as rotas de empresa não exigem a confirmação', async () => {
    const empresa = await criarEmpresa();
    const usuario = await criarUsuario();
    await vincular(empresa, usuario.id);
    const antes = await entrar(app, usuario.email);
    expect((await lerOrganizacao(app, antes)).status).toBe(200);

    const cadastrado = await cadastrar(app, usuario);
    expect((await lerOrganizacao(app, cadastrado.sessao)).status).toBe(200);

    const nova = await entrar(app, usuario.email);
    expect(await situacao(app, nova)).toMatchObject({ cadastrado: true, sessaoConfirmada: false });
    expect((await lerOrganizacao(app, nova)).status).toBe(200);
    const verificado = await verificar(app, nova, {
      corpo: { codigo: codigoNoPasso(cadastrado.segredo, cadastrado.passo + 1) },
    });
    expect(verificado.status).toBe(200);
    expect((await lerOrganizacao(app, nova)).status).toBe(200);
  });

  it('não admin com 2FA confirmado continua barrado em /plataforma por somente_admin_plataforma', async () => {
    const usuario = await criarUsuario();
    const cadastrado = await cadastrar(app, usuario);
    const recusa = await planos(app, cadastrado.sessao);
    expect(recusa.status).toBe(403);
    expect(erroDe(recusa).codigo).toBe('somente_admin_plataforma');
  });
});

describe('S2.4a · sem sessão', () => {
  // App novo por bloco: o limite de login por IP (30 a cada 15 min) é por app.
  beforeAll(() => {
    app = novaApp();
  });

  it('GET e POST sem cookie → 401', async () => {
    expect((await request(app).get(`${PREFIXO}/segundo-fator`)).status).toBe(401);
    const post = await request(app)
      .post(`${PREFIXO}/segundo-fator/verificar`)
      .set('X-CSRF-Token', 'x')
      .send({ codigo: '123456' });
    expect(post.status).toBe(401);
  });
});
