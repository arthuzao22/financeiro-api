// S1.3 · revisões (docs/04 P06): corridas entre a conferência e a escrita (bloqueio da conta e
// 42501 do RLS virando 401/404), cookies __Host- com Secure, limite geral, CORS só do painel.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  auditoriasDo,
  banco,
  cookie,
  cookiesDe,
  criarEmpresa,
  criarUsuario,
  encerrarTudo,
  entrar,
  erroDe,
  estadoDoUsuario,
  gravarBloqueio,
  lerMe,
  novaApp,
  novaAppCom,
  PREFIXO,
  SENHA,
  sessaoAtualDo,
  sessoesDo,
  suspenderVinculo,
  tentarLogin,
  trocar,
  valorDoCookie,
  vincular,
} from './cenario-de-auth.js';
import { UsuariosComIntervalo } from './usuarios-com-intervalo.js';
import { VinculosComIntervalo } from './vinculos-com-intervalo.js';

afterAll(encerrarTudo);

const MINUTO = 60_000;
const ORIGEM_DO_PAINEL = 'http://localhost:5173';

describe('corrida do bloqueio (entre a leitura das credenciais e a gravação)', () => {
  it('bloqueio gravado depois da leitura: a senha certa dá 401 credenciais_invalidas, sem sessão', async () => {
    const usuario = await criarUsuario();
    const ate = new Date(Date.now() + 15 * MINUTO);
    const usuarios = new UsuariosComIntervalo(async () => gravarBloqueio(usuario.id, ate, 0));
    const app = novaAppCom({ usuarios });

    const resposta = await tentarLogin(app, usuario.email);

    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('credenciais_invalidas');
    expect(resposta.headers['set-cookie']).toBeUndefined();
    expect(await sessoesDo(usuario.id)).toEqual([]);
    expect(await auditoriasDo(usuario.id, 'auth.login')).toEqual([]);
    const estado = await estadoDoUsuario(usuario.id);
    expect(estado.ultimoLoginEm).toBeNull();
    expect(estado.bloqueadoAte?.getTime()).toBe(ate.getTime());
  });

  it('falha em conta bloqueada depois da leitura não soma falha nem estende bloqueado_ate', async () => {
    const usuario = await criarUsuario();
    const ate = new Date(Date.now() + 7 * MINUTO);
    const usuarios = new UsuariosComIntervalo(async () => gravarBloqueio(usuario.id, ate, 3));
    const app = novaAppCom({ usuarios });

    const resposta = await tentarLogin(app, usuario.email, 'senha-errada');

    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('credenciais_invalidas');
    const estado = await estadoDoUsuario(usuario.id);
    expect(estado.falhasLogin).toBe(3);
    expect(estado.bloqueadoAte?.getTime()).toBe(ate.getTime());
  });

  it('a 5ª falha com o bloqueio vencido no banco bloqueia de novo por 15 min', async () => {
    const usuario = await criarUsuario();
    await gravarBloqueio(usuario.id, new Date(Date.now() - MINUTO), 4);
    const app = novaApp();

    await tentarLogin(app, usuario.email, 'senha-errada');

    const estado = await estadoDoUsuario(usuario.id);
    expect(estado.falhasLogin).toBe(0);
    expect((estado.bloqueadoAte?.getTime() ?? 0) - Date.now()).toBeGreaterThan(14 * MINUTO);
  });
});

describe('42501 (RLS recusou a escrita) vira 401/404, nunca 500', () => {
  it('login: vínculo suspenso entre a listagem e o INSERT da sessão → 401 credenciais_invalidas, sem sessão nem auditoria', async () => {
    const usuario = await criarUsuario();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id);
    const vinculos = new VinculosComIntervalo({
      depoisDeListar: async () => suspenderVinculo(empresa, usuario.id),
    });
    const app = novaAppCom({ vinculos });

    const resposta = await tentarLogin(app, usuario.email);

    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('credenciais_invalidas');
    expect(await sessoesDo(usuario.id)).toEqual([]);
    expect(await auditoriasDo(usuario.id, 'auth.login')).toEqual([]);
    expect((await estadoDoUsuario(usuario.id)).ultimoLoginEm).toBeNull();
  });

  it('autenticar: vínculo suspenso entre a conferência e o registro de uso → 401 sessao_invalida', async () => {
    const usuario = await criarUsuario();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id);
    const vinculos = new VinculosComIntervalo({
      depoisDeConferir: { organizacaoId: empresa, acao: async () => suspenderVinculo(empresa, usuario.id) },
    });
    const app = novaAppCom({ vinculos });
    const sessao = await entrar(app, usuario.email);
    const { id } = await sessaoAtualDo(usuario.id);
    await banco.comSistema(
      async (tx) =>
        tx.$executeRaw`update sessoes set ultimo_uso_em = now() - interval '1 hour' where id = ${id}::uuid`,
    );

    const resposta = await lerMe(app, sessao.sid);

    expect(resposta.status).toBe(401);
    expect(erroDe(resposta).codigo).toBe('sessao_invalida');
    // A próxima requisição vê o vínculo suspenso e revoga a sessão.
    expect((await lerMe(app, sessao.sid)).status).toBe(401);
    expect((await sessaoAtualDo(usuario.id)).revogadaEm).not.toBeNull();
  });

  it('troca: vínculo com a empresa nova suspenso entre a conferência e o UPDATE → 404, empresa ativa mantida', async () => {
    const usuario = await criarUsuario();
    const atual = await criarEmpresa();
    await vincular(atual, usuario.id);
    const nova = await criarEmpresa();
    await vincular(nova, usuario.id);
    const vinculos = new VinculosComIntervalo({
      depoisDeConferir: { organizacaoId: nova, acao: async () => suspenderVinculo(nova, usuario.id) },
    });
    const app = novaAppCom({ vinculos });
    const sessao = await entrar(app, usuario.email);

    const resposta = await trocar(app, sessao, nova);

    expect(resposta.status).toBe(404);
    expect(erroDe(resposta).codigo).toBe('nao_encontrado');
    expect((await sessaoAtualDo(usuario.id)).organizacaoAtivaId).toBe(atual);
    expect(await auditoriasDo(usuario.id, 'auth.trocar_organizacao')).toEqual([]);
  });
});

describe('cookies de produção (__Host-, Secure)', () => {
  it('com seguro: __Host-sid (Secure, HttpOnly, Path=/, sem Domain) e __Host-csrf (Secure, legível)', async () => {
    const app = novaAppCom({ seguro: true });
    const usuario = await criarUsuario();

    const resposta = await tentarLogin(app, usuario.email);

    expect(resposta.status).toBe(200);
    const sid = cookie(resposta, '__Host-sid');
    for (const atributo of [/Secure/, /HttpOnly/, /Path=\/(;|$)/, /SameSite=Lax/]) {
      expect(sid).toMatch(atributo);
    }
    expect(sid).not.toMatch(/Domain=/i);
    const csrf = cookie(resposta, '__Host-csrf');
    expect(csrf).toMatch(/Secure/);
    expect(csrf).not.toMatch(/HttpOnly/);
    expect(cookiesDe(resposta).some((c) => c.startsWith('sid=') || c.startsWith('csrf='))).toBe(false);
  });

  it('com seguro: a sessão vem do __Host-sid; o cookie sid simples é ignorado', async () => {
    const app = novaAppCom({ seguro: true });
    const usuario = await criarUsuario();
    const token = valorDoCookie(await tentarLogin(app, usuario.email), '__Host-sid');

    expect((await request(app).get(`${PREFIXO}/me`).set('Cookie', `__Host-sid=${token}`)).status).toBe(200);
    const simples = await request(app).get(`${PREFIXO}/me`).set('Cookie', `sid=${token}`);
    expect(simples.status).toBe(401);
    expect(erroDe(simples).codigo).toBe('nao_autenticado');
  });

  it('com seguro: o logout apaga __Host-sid e __Host-csrf', async () => {
    const app = novaAppCom({ seguro: true });
    const usuario = await criarUsuario();
    const login = await tentarLogin(app, usuario.email);
    const token = valorDoCookie(login, '__Host-sid');
    const csrf = valorDoCookie(login, '__Host-csrf');

    const resposta = await request(app)
      .post(`${PREFIXO}/logout`)
      .set('Cookie', `__Host-sid=${token}`)
      .set('X-CSRF-Token', csrf)
      .set('Idempotency-Key', 'logout-host-0001')
      .send({});

    expect(resposta.status).toBe(200);
    expect(cookie(resposta, '__Host-sid')).toMatch(
      /Expires=Thu, 01 Jan 1970.*Secure|Secure.*Expires=Thu, 01 Jan 1970/,
    );
    expect(cookie(resposta, '__Host-csrf')).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('em desenvolvimento: sid e csrf, sem Secure', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const resposta = await tentarLogin(app, usuario.email);
    expect(cookie(resposta, 'sid')).not.toMatch(/Secure/);
    expect(cookie(resposta, 'csrf')).not.toMatch(/Secure/);
    expect(cookiesDe(resposta).some((c) => c.startsWith('__Host-'))).toBe(false);
  });
});

describe('limite geral (LIMITE_REQUISICOES_POR_MINUTO por cookie ou IP, mais o balde de 401)', () => {
  it('sem cookie, conta por IP em toda a API (inclusive /saude) → 429 limite_excedido', async () => {
    const app = novaApp({ porMinuto: 5 });
    for (let i = 0; i < 5; i++) expect((await request(app).get('/api/v1/nada-aqui')).status).toBe(404);
    const resposta = await request(app).get('/api/v1/saude');
    expect(resposta.status).toBe(429);
    expect(erroDe(resposta).codigo).toBe('limite_excedido');
  });

  it('com cookie de sessão, conta pelo cookie: estoura a sessão sem barrar o IP sem cookie', async () => {
    const app = novaApp({ porMinuto: 5 });
    const usuario = await criarUsuario();
    const sessao = await entrar(app, usuario.email);
    for (let i = 0; i < 5; i++) expect((await lerMe(app, sessao.sid)).status).toBe(200);

    expect((await lerMe(app, sessao.sid)).status).toBe(429);
    expect((await request(app).get('/api/v1/nada-aqui')).status).toBe(404);
  });

  it('cookies aleatórios: o balde de 401 por IP barra depois do limite; 200 não conta nele', async () => {
    const app = novaApp({ porMinuto: 5 });
    const usuario = await criarUsuario();
    const sessao = await entrar(app, usuario.email);
    for (let i = 0; i < 4; i++) expect((await lerMe(app, sessao.sid)).status).toBe(200);
    const aleatorio = (i: number): string => String(i).padStart(43, 'x');
    for (let i = 0; i < 5; i++) expect((await lerMe(app, aleatorio(i))).status).toBe(401);

    const resposta = await lerMe(app, aleatorio(99));
    expect(resposta.status).toBe(429);
    expect(erroDe(resposta).codigo).toBe('limite_excedido');
  });
});

describe('CORS só para o painel (WEB_ORIGEM)', () => {
  it('origem exata recebe Allow-Origin e Allow-Credentials, com Vary: Origin', async () => {
    const resposta = await request(novaApp()).get('/api/v1/nada-aqui').set('Origin', ORIGEM_DO_PAINEL);
    expect(resposta.headers['access-control-allow-origin']).toBe(ORIGEM_DO_PAINEL);
    expect(resposta.headers['access-control-allow-credentials']).toBe('true');
    expect(resposta.headers.vary).toMatch(/Origin/);
  });

  it.each(['http://evil.test', 'https://localhost:5173', 'http://localhost:5174', 'null'])(
    'origem estranha (%s) não recebe nenhum header de CORS',
    async (origem) => {
      const app = novaApp();
      for (const pedido of [
        request(app).get('/api/v1/nada-aqui').set('Origin', origem),
        request(app)
          .options(`${PREFIXO}/login`)
          .set('Origin', origem)
          .set('Access-Control-Request-Method', 'POST'),
      ]) {
        const resposta = await pedido;
        const cors = Object.keys(resposta.headers).filter((h) => h.startsWith('access-control-'));
        expect(cors).toEqual([]);
        expect(resposta.headers.vary).toMatch(/Origin/);
      }
    },
  );

  it('preflight do painel → 204 com métodos, headers (CSRF e Idempotency-Key) e cache', async () => {
    const resposta = await request(novaApp())
      .options(`${PREFIXO}/logout`)
      .set('Origin', ORIGEM_DO_PAINEL)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-csrf-token,idempotency-key');
    expect(resposta.status).toBe(204);
    expect(resposta.headers['access-control-allow-origin']).toBe(ORIGEM_DO_PAINEL);
    expect(resposta.headers['access-control-allow-credentials']).toBe('true');
    expect(resposta.headers['access-control-allow-methods']).toMatch(/POST/);
    expect(resposta.headers['access-control-allow-headers']).toMatch(/x-csrf-token/);
    expect(resposta.headers['access-control-allow-headers']).toMatch(/idempotency-key/);
    expect(resposta.headers['access-control-max-age']).toBe('600');
  });

  it('o login pela origem do painel responde com CORS e cookies', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    const resposta = await request(app)
      .post(`${PREFIXO}/login`)
      .set('Origin', ORIGEM_DO_PAINEL)
      .send({ email: usuario.email, senha: SENHA });
    expect(resposta.status).toBe(200);
    expect(resposta.headers['access-control-allow-origin']).toBe(ORIGEM_DO_PAINEL);
    expect(cookie(resposta, 'sid')).toBeDefined();
  });
});
