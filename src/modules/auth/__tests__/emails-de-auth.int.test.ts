// S1.4 · e-mails de identidade no worker: preparadores do job auth.enviar-email (redefinição com o
// ritmo de 2 min / 5 por hora; aviso de bloqueio D28), anulação de convite por empresa e o caminho
// ponta a ponta esqueci-senha → outbox → pg-boss (real, no banco de teste) → e-mail → redefinir.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PoliticaDeTokenSenha } from '../../../domain/autenticacao/politica-de-token-senha.js';
import { EnviadorDeEmailEmMemoria } from '../../../infra/email/__tests__/enviador-de-email-em-memoria.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import { uuidDaChave } from '../../../infra/ids/uuid-de-chave.js';
import { AgendadorDeJobs } from '../../../infra/jobs/agendador-de-jobs.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { TokenOpaco } from '../../../infra/seguranca/token-opaco.js';
import { CartasDeEmail } from '../emails/cartas-de-email.js';
import { EnfileirarEmail } from '../eventos/enfileirar-email.destino.js';
import type { TipoDeEmailDeAuth } from '../eventos/eventos-de-auth.js';
import { EmailDeAvisoDeBloqueio } from '../jobs/email-de-aviso-de-bloqueio.js';
import { EmailDeRedefinicao } from '../jobs/email-de-redefinicao.js';
import { EnviarEmailDeAuth } from '../jobs/enviar-email-de-auth.tarefa.js';
import type { PreparadorDeEmail } from '../jobs/preparador-de-email.js';
import { TokensSenhaRepository } from '../repositories/tokens-senha.repository.js';
import { UsuariosRepository } from '../repositories/usuarios.repository.js';
import { EmissorDeTokenSenha } from '../services/emissor-de-token-senha.js';
import { banco, criarEmpresa, criarUsuario, encerrarTudo, novaApp, vincular } from './cenario-de-auth.js';
import {
  desativarUsuario,
  emitirToken,
  esqueci,
  eventosDo,
  redefinir,
  tokenDoTexto,
  tokenPeloClaro,
  tokensDo,
} from './cenario-de-senha.js';

const ORIGEM = 'http://painel.teste.local';
const MINUTO = 60_000;
const FILA = 'auth.enviar-email';

const politica = new PoliticaDeTokenSenha();
const usuarios = new UsuariosRepository();
const tokens = new TokensSenhaRepository();
const emissor = new EmissorDeTokenSenha(tokens, politica);
const cartas = new CartasDeEmail(ORIGEM, {
  redefinicaoMinutos: 30,
  conviteHoras: 48,
  verificacaoHoras: 48,
  bloqueioMinutos: 15,
  falhasParaBloquear: 5,
});
const redefinicao = new EmailDeRedefinicao({ banco, usuarios, tokens, emissor, politica, cartas });
const aviso = new EmailDeAvisoDeBloqueio(banco, usuarios, cartas);

afterAll(encerrarTudo);

describe('EmailDeRedefinicao (preparador do job, comUsuario)', () => {
  it('usuário inativo → null e nenhum token', async () => {
    const usuario = await criarUsuario();
    await desativarUsuario(usuario.id);
    expect(await redefinicao.preparar(usuario.id)).toBeNull();
    expect(await tokensDo(usuario.id)).toEqual([]);
  });

  it('sem histórico: e-mail para o usuário com um link de 30 min cujo sha256 é o do banco', async () => {
    const usuario = await criarUsuario();
    const antes = Date.now();

    const email = await redefinicao.preparar(usuario.id);

    if (email === null) throw new Error('sem e-mail');
    expect(email.para).toBe(usuario.email);
    expect(email.texto).toContain(`${ORIGEM}/redefinir-senha?token=`);
    const token = tokenDoTexto(email.texto);
    expect(token).toMatch(TokenOpaco.FORMATO);
    const [gravado, ...outros] = await tokensDo(usuario.id);
    if (gravado === undefined) throw new Error('sem token gravado');
    expect(outros).toEqual([]);
    expect(gravado.tokenHash).toBe(TokenOpaco.hash(token));
    expect(gravado.tokenHash).not.toBe(token);
    expect(gravado).toMatchObject({ finalidade: 'redefinir_senha', usadoEm: null, organizacaoId: null });
    expect(gravado.expiraEm.getTime()).toBeGreaterThanOrEqual(antes + 30 * MINUTO - 1000);
    expect(gravado.expiraEm.getTime()).toBeLessThanOrEqual(Date.now() + 30 * MINUTO + 1000);
  });

  it('link pendente criado há menos de 2 min → null, sem token novo', async () => {
    const usuario = await criarUsuario();
    const pendente = await emitirToken(usuario.id, 'redefinir_senha', { criadoHa: 1 });

    expect(await redefinicao.preparar(usuario.id)).toBeNull();

    expect(await tokensDo(usuario.id)).toHaveLength(1);
    expect((await tokenPeloClaro(pendente))?.usadoEm).toBeNull();
  });

  it('pendente com mais de 2 min → emite um novo e anula o anterior (só o último link funciona)', async () => {
    const usuario = await criarUsuario();
    const anterior = await emitirToken(usuario.id, 'redefinir_senha', { criadoHa: 3 });

    const email = await redefinicao.preparar(usuario.id);

    const novo = tokenDoTexto(email?.texto ?? '');
    expect((await tokenPeloClaro(anterior))?.usadoEm).not.toBeNull();
    expect((await tokenPeloClaro(novo))?.usadoEm).toBeNull();
    expect(await tokensDo(usuario.id)).toHaveLength(2);
  });

  it('5 links na última hora (mesmo usados e sem pendente) → null, sem token novo', async () => {
    const usuario = await criarUsuario();
    for (const criadoHa of [50, 40, 30, 20, 10]) {
      await emitirToken(usuario.id, 'redefinir_senha', { criadoHa, usado: true });
    }

    expect(await redefinicao.preparar(usuario.id)).toBeNull();

    expect(await tokensDo(usuario.id)).toHaveLength(5);
  });

  it('links de mais de 1 h atrás não contam no teto', async () => {
    const usuario = await criarUsuario();
    for (const criadoHa of [70, 65, 62, 61, 20]) {
      await emitirToken(usuario.id, 'redefinir_senha', { criadoHa, usado: true, minutos: 30 });
    }
    expect(await redefinicao.preparar(usuario.id)).not.toBeNull();
  });

  it('o convite pendente não conta para o ritmo nem é anulado pela redefinição', async () => {
    const usuario = await criarUsuario();
    const empresa = await criarEmpresa();
    await vincular(empresa, usuario.id, { status: 'convidado' });
    const convite = await emitirToken(usuario.id, 'convite', { organizacaoId: empresa, criadoHa: 0 });

    expect(await redefinicao.preparar(usuario.id)).not.toBeNull();

    expect((await tokenPeloClaro(convite))?.usadoEm).toBeNull();
  });
});

describe('EmailDeAvisoDeBloqueio (D28)', () => {
  it('usuário inativo → null', async () => {
    const usuario = await criarUsuario();
    await desativarUsuario(usuario.id);
    expect(await aviso.preparar(usuario.id)).toBeNull();
  });

  it('usuário ativo → a carta de conta bloqueada, sem token', async () => {
    const usuario = await criarUsuario();
    const email = await aviso.preparar(usuario.id);
    expect(email).toEqual(cartas.contaBloqueada(usuario.email));
    expect(email?.texto).not.toContain('token=');
    expect(await tokensDo(usuario.id)).toEqual([]);
  });
});

describe('Convite: um link novo só anula o convite pendente da mesma empresa', () => {
  it('emitir convite da empresa A anula o pendente de A e mantém o de B', async () => {
    const usuario = await criarUsuario();
    const a = await criarEmpresa();
    const b = await criarEmpresa();
    await vincular(a, usuario.id, { status: 'convidado' });
    await vincular(b, usuario.id, { status: 'convidado' });
    const antigoA = await emitirToken(usuario.id, 'convite', { organizacaoId: a });
    const pendenteB = await emitirToken(usuario.id, 'convite', { organizacaoId: b });

    const novoA = await banco.comSistema(async (tx) =>
      emissor.emitir(tx, { usuarioId: usuario.id, finalidade: 'convite', organizacaoId: a }),
    );

    expect((await tokenPeloClaro(antigoA))?.usadoEm).not.toBeNull();
    expect((await tokenPeloClaro(pendenteB))?.usadoEm).toBeNull();
    expect(await tokenPeloClaro(novoA)).toMatchObject({ organizacaoId: a, usadoEm: null });
  });

  it('anularPendentes do convite de A não toca a redefinição pendente', async () => {
    const usuario = await criarUsuario();
    const a = await criarEmpresa();
    await vincular(a, usuario.id, { status: 'convidado' });
    const convite = await emitirToken(usuario.id, 'convite', { organizacaoId: a });
    const link = await emitirToken(usuario.id, 'redefinir_senha');

    await banco.comSistema(async (tx) =>
      tokens.anularPendentes(tx, { usuarioId: usuario.id, finalidade: 'convite', organizacaoId: a }),
    );

    expect((await tokenPeloClaro(convite))?.usadoEm).not.toBeNull();
    expect((await tokenPeloClaro(link))?.usadoEm).toBeNull();
  });
});

describe('Ponta a ponta com pg-boss real: esqueci-senha → outbox → job → e-mail → redefinir', () => {
  const dono = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_MIGRACAO ?? '' });
  const enviador = new EnviadorDeEmailEmMemoria();
  const rastreador = new RastreadorEmMemoria();
  const agendador = new AgendadorDeJobs(
    process.env.TEST_DATABASE_URL_MIGRACAO ?? '',
    criarLogger('silent'),
    rastreador,
  );
  const preparadores = new Map<TipoDeEmailDeAuth, PreparadorDeEmail>([
    ['redefinicao', redefinicao],
    ['aviso_bloqueio', aviso],
  ]);
  const tarefa = new EnviarEmailDeAuth(preparadores, enviador, { tentativas: 1, intervaloSegundos: 1 });

  beforeAll(async () => {
    // O schema do pg-boss sobrevive entre execuções, mas os ids do outbox recomeçam com o banco
    // de teste: sem limpar, `outbox:<id>` de uma execução anterior já existiria.
    await dono.query('drop schema if exists pgboss cascade');
    await agendador.iniciar([], [tarefa]);
  }, 30_000);

  afterAll(async () => {
    await agendador.parar();
    await dono.end();
  });

  function emailsPara(email: string): Email[] {
    return enviador.enviados.filter((e) => e.para === email);
  }

  async function jobsDaChave(chave: string): Promise<{ id: string; data: unknown }[]> {
    const { rows } = await dono.query<{ id: string; data: unknown }>(
      'select id::text as id, data from pgboss.job where name = $1 and singleton_key = $2',
      [FILA, chave],
    );
    return rows;
  }

  it('um job por evento (singleton outbox:<id>, id determinístico); o e-mail sai e o link redefine', async () => {
    const app = novaApp();
    const usuario = await criarUsuario();
    expect((await esqueci(app, { email: usuario.email })).status).toBe(200);
    const [evento] = await eventosDo(usuario.id, 'auth.redefinicao_solicitada');
    if (evento === undefined) throw new Error('evento não publicado');
    const destino = new EnfileirarEmail('redefinicao', agendador);
    const chave = `outbox:${evento.id.toString()}`;

    await destino.entregar(evento);
    await destino.entregar(evento);

    const jobs = await jobsDaChave(chave);
    expect(jobs).toEqual([
      { id: uuidDaChave(`${FILA}:${chave}`), data: { tipo: 'redefinicao', usuarioId: usuario.id } },
    ]);

    await vi.waitFor(
      () => {
        expect(emailsPara(usuario.email)).toHaveLength(1);
      },
      { timeout: 20_000, interval: 200 },
    );
    const [email] = emailsPara(usuario.email);
    const token = tokenDoTexto(email?.texto ?? '');
    expect((await redefinir(app, token)).status).toBe(200);
    expect(rastreador.erros).toEqual([]);
  }, 30_000);
});
