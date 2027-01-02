import { randomInt } from 'node:crypto';
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { z } from 'zod';
import { App } from '../../../app.js';
import { Env } from '../../../config/env.js';
import { montarAuditoria } from '../../../composicao/auditoria.js';
import type { PecasAuth } from '../../../composicao/auth.js';
import { montarBase, type Base } from '../../../composicao/base.js';
import { montarLivroNasContas, montarMovimentacoes } from '../../../composicao/movimentacoes.js';
import { montarNotificacoes } from '../../../composicao/notificacoes.js';
import {
  montarArmazenamento,
  montarArquivos,
  montarServicoDeArquivos,
} from '../../../composicao/arquivos.js';
import { montarCentralDeAprovacoes, montarRegrasDeAprovacao } from '../../../composicao/aprovacoes.js';
import { montarAssinaturas } from '../../../composicao/assinaturas.js';
import { montarAvulsas } from '../../../composicao/avulsas.js';
import { montarBaixas, montarEstornos } from '../../../composicao/baixas.js';
import { montarCadastro } from '../../../composicao/cadastro.js';
import { montarCentrosDeCusto } from '../../../composicao/centros-de-custo.js';
import { montarConciliacao, montarExtratos } from '../../../composicao/conciliacao.js';
import { montarContasFinanceiras } from '../../../composicao/contas-financeiras.js';
import { montarEquipe } from '../../../composicao/equipe.js';
import { montarImportacoes, montarMapeamentosCsv } from '../../../composicao/extratos.js';
import { montarMiddlewares } from '../../../composicao/middlewares.js';
import { montarModulosDaEmpresa, montarOrganizacoes } from '../../../composicao/organizacoes.js';
import { montarPessoas } from '../../../composicao/pessoas.js';
import {
  montarCategorias,
  montarEstruturaDre,
  montarModeloDaPlataforma,
} from '../../../composicao/plano-de-contas.js';
import { montarPlataforma } from '../../../composicao/plataforma.js';
import { montarRecorrencias } from '../../../composicao/recorrencias.js';
import { montarSaude } from '../../../composicao/saude.js';
import { montarSegundoFator } from '../../../composicao/segundo-fator.js';
import { montarSenha } from '../../../composicao/senha.js';
import { montarParcelas, montarTitulos } from '../../../composicao/titulos.js';
import { montarContainer, type Container } from '../../../container.js';
import { PoliticaDeBloqueio } from '../../../domain/autenticacao/politica-de-bloqueio.js';
import { PoliticaDeSessao } from '../../../domain/autenticacao/politica-de-sessao.js';
import type { Papel, PermissaoDaEmpresa, PermissaoDoGrupo } from '../../../domain/permissoes/catalogo.js';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import { Banco } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { AssinadorCsrf } from '../../../infra/seguranca/assinador-csrf.js';
import { HasherDeSenha } from '../../../infra/seguranca/hasher-de-senha.js';
import { nomesDeCookies } from '../../../shared/http/cookies.js';
import { WebAuthController } from '../controllers/web-auth.controller.js';
import { MeMapper } from '../mappers/me.mapper.js';
import { MeComCsrfSchema } from '../openapi/auth.respostas.js';
import { SessoesRepository } from '../repositories/sessoes.repository.js';
import { UsuariosRepository } from '../repositories/usuarios.repository.js';
import { VinculosRepository } from '../repositories/vinculos.repository.js';
import { AutenticadorDeCredenciais } from '../services/autenticador-de-credenciais.js';
import { SessoesService } from '../services/sessoes.service.js';
import { WebAuthService } from '../services/web-auth.service.js';

/**
 * Cenários da S1.3 (login web) no Postgres real. Cada teste cria o próprio usuário, empresas e
 * grupo (em `banco.comSistema`, como a plataforma faria) e, para o rate limit em memória não
 * vazar entre testes, o próprio app (`novaApp`): sem `REDIS_URL`, cada container tem o seu
 * contador por IP e por e-mail.
 */

export const SENHA = 'Senha-Correta-123';
export const SEGREDO_COOKIE = 'segredo-de-teste-com-mais-de-32-caracteres';
export const PREFIXO = '/api/v1/auth';

/** Usuário da aplicação (sujeito ao RLS); `comSistema` prepara e confere as linhas. */
export const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

const pools: Banco[] = [];

export interface OpcoesDaApp {
  /** `LIMITE_REQUISICOES_POR_MINUTO` (padrão alto aqui, para o limite geral não interferir). */
  readonly porMinuto?: number;
}

function envDeTeste(opcoes: OpcoesDaApp): Env {
  return Env.carregar({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    LOG_LEVEL: 'silent',
    COOKIE_SEGREDO: SEGREDO_COOKIE,
    LIMITE_REQUISICOES_POR_MINUTO: String(opcoes.porMinuto ?? 10_000),
  });
}

/** App novo pela composição real (`montarContainer`), com o próprio pool e rate limit em memória. */
export function novaApp(opcoes: OpcoesDaApp = {}): Express {
  const container = montarContainer(envDeTeste(opcoes));
  pools.push(container.banco);
  return new App(container).montar();
}

export interface Substitutos extends OpcoesDaApp {
  /** Repository de usuários trocado (corridas entre a leitura e a escrita). */
  readonly usuarios?: UsuariosRepository;
  readonly vinculos?: VinculosRepository;
  /** Cookies `Secure` com prefixo `__Host-` (o que a produção usa). */
  readonly seguro?: boolean;
}

/**
 * Mesma montagem do `montarAuth` (src/composicao/auth.ts), com peças trocáveis. Só para os
 * cenários que precisam de um dublê ou dos cookies de produção; o resto usa `novaApp`.
 */
function montarAuthCom(base: Base, subst: Substitutos): PecasAuth {
  const { banco: pool, env } = base;
  const usuarios = subst.usuarios ?? new UsuariosRepository();
  const vinculos = subst.vinculos ?? new VinculosRepository();
  const politica = new PoliticaDeSessao();
  const sessoes = new SessoesService({ banco: pool, sessoes: new SessoesRepository(), vinculos, politica });
  const hasher = new HasherDeSenha();
  const bloqueio = new PoliticaDeBloqueio();
  const outbox = new OutboxPublisher();
  const autenticador = new AutenticadorDeCredenciais({ banco: pool, usuarios, hasher, bloqueio, outbox });
  const csrf = new AssinadorCsrf(env.valores.COOKIE_SEGREDO);
  const deps = {
    banco: pool,
    autenticador,
    sessoes,
    usuarios,
    vinculos,
    mapper: new MeMapper(),
    auditor: new Auditor(),
    csrf,
    modulos: montarModulosDaEmpresa(base),
  };
  const seguro = subst.seguro ?? false;
  const cookies = nomesDeCookies(seguro);
  const controller = new WebAuthController(new WebAuthService(deps), { seguro, nomes: cookies });
  return { controller, sessoes, csrf, cookies, segundoFator: montarSegundoFator(base) };
}

export function novaAppCom(subst: Substitutos): Express {
  const base = montarBase(envDeTeste(subst));
  pools.push(base.banco);
  const auth = montarAuthCom(base, subst);
  const arquivos = montarServicoDeArquivos(base, montarArmazenamento(base));
  const container: Container = {
    ...base,
    redis: null,
    controllers: {
      saude: montarSaude(base.banco, null),
      auth: auth.controller,
      senha: montarSenha(base),
      segundoFator: auth.segundoFator.controller,
      organizacao: montarOrganizacoes(base),
      equipe: montarEquipe(base, auth.sessoes),
      plataforma: montarPlataforma(base, auth.sessoes),
      cadastro: montarCadastro(base),
      assinaturas: montarAssinaturas(base),
      arquivos: montarArquivos(arquivos),
      notificacoes: montarNotificacoes(base),
      auditoria: montarAuditoria(base),
      modeloPlanoDeContas: montarModeloDaPlataforma(base),
      pessoas: montarPessoas(base),
      categorias: montarCategorias(base),
      estruturaDre: montarEstruturaDre(base),
      contas: montarContasFinanceiras(base),
      centrosDeCusto: montarCentrosDeCusto(base),
      titulos: montarTitulos(base, arquivos),
      parcelas: montarParcelas(base),
      recorrencias: montarRecorrencias(base),
      baixas: montarBaixas(base, arquivos),
      estornos: montarEstornos(base),
      avulsas: montarAvulsas(base),
      movimentacoes: montarMovimentacoes(base),
      livroNasContas: montarLivroNasContas(base),
      importacoes: montarImportacoes(base, arquivos),
      mapeamentosCsv: montarMapeamentosCsv(base),
      conciliacao: montarConciliacao(base),
      extratos: montarExtratos(base),
      regrasDeAprovacao: montarRegrasDeAprovacao(base),
      centralDeAprovacoes: montarCentralDeAprovacoes(base),
    },
    middlewares: montarMiddlewares(base, auth, null),
  };
  return new App(container).montar();
}

export async function encerrarTudo(): Promise<void> {
  await Promise.all(pools.splice(0).map(async (pool) => pool.encerrar()));
  await banco.encerrar();
}

let hashDaSenha: Promise<string> | undefined;

/** Argon2id da `SENHA`, gerado uma vez por arquivo. */
async function hashPadrao(): Promise<string> {
  hashDaSenha ??= new HasherDeSenha().gerarHash(SENHA);
  return hashDaSenha;
}

export interface UsuarioDeTeste {
  readonly id: string;
  readonly email: string;
}

export async function criarUsuario(
  opcoes: { ativo?: boolean; senhaHash?: string } = {},
): Promise<UsuarioDeTeste> {
  const id = novoUuidV7();
  const email = `u-${id}@teste.local`;
  const senhaHash = opcoes.senhaHash ?? (await hashPadrao());
  const ativo = opcoes.ativo ?? true;
  await banco.comSistema(async (tx) =>
    tx.usuario.createMany({ data: [{ id, nome: 'Usuário Teste', email, senhaHash, ativo }] }),
  );
  return { id, email };
}

/** CNPJ de teste no formato do CHECK (o DV é conferido na aplicação, não no banco). */
function novoDocumento(): string {
  return Array.from({ length: 14 }, () => randomInt(10).toString()).join('');
}

export type StatusEmpresa = 'pendente' | 'ativa' | 'suspensa' | 'rejeitada';

export async function criarEmpresa(
  opcoes: { status?: StatusEmpresa; nome?: string; grupoId?: string } = {},
): Promise<string> {
  const id = novoUuidV7();
  const status = opcoes.status ?? 'ativa';
  const nome = opcoes.nome ?? `Empresa ${id.slice(-4)}`;
  const grupoId = opcoes.grupoId ?? null;
  await banco.comSistema(
    async (tx) => tx.$executeRaw`
      insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro, grupo_id)
      values (${id}::uuid, ${`${nome} Ltda`}, ${nome}, ${novoDocumento()}, ${status}, 'plataforma', ${grupoId}::uuid)`,
  );
  return id;
}

export interface Grupo {
  readonly grupoId: string;
  readonly titularId: string;
  readonly nome: string;
}

/** Grupo ativo com a titular, numa transação (a FK composta da titular é adiável). */
export async function criarGrupo(): Promise<Grupo> {
  const grupoId = novoUuidV7();
  const titularId = novoUuidV7();
  const nome = `Grupo ${grupoId.slice(-4)}`;
  await banco.comSistema(async (tx) => {
    await tx.$executeRaw`
      insert into grupos_economicos (id, nome, titular_organizacao_id) values (${grupoId}::uuid, ${nome}, ${titularId}::uuid)`;
    await tx.$executeRaw`
      insert into organizacoes (id, razao_social, nome_fantasia, documento, status, origem_cadastro, grupo_id)
      values (${titularId}::uuid, 'Titular Ltda', 'Titular', ${novoDocumento()}, 'ativa', 'plataforma', ${grupoId}::uuid)`;
  });
  return { grupoId, titularId, nome };
}

export interface OpcoesVinculo {
  readonly papel?: Papel;
  readonly status?: 'convidado' | 'ativo' | 'suspenso';
  readonly extras?: PermissaoDaEmpresa[];
  readonly negadas?: PermissaoDaEmpresa[];
}

export async function vincular(
  organizacaoId: string,
  usuarioId: string,
  opcoes: OpcoesVinculo = {},
): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.organizacaoUsuario.createMany({
      data: [
        {
          id: novoUuidV7(),
          organizacaoId,
          usuarioId,
          papel: opcoes.papel ?? 'financeiro',
          status: opcoes.status ?? 'ativo',
          permissoesExtra: opcoes.extras ?? [],
          permissoesNegadas: opcoes.negadas ?? [],
        },
      ],
    }),
  );
}

export async function vincularAoGrupo(
  grupoId: string,
  usuarioId: string,
  opcoes: { status?: 'ativo' | 'suspenso'; negadas?: PermissaoDoGrupo[] } = {},
): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.grupoUsuario.createMany({
      data: [
        {
          id: novoUuidV7(),
          grupoId,
          usuarioId,
          status: opcoes.status ?? 'ativo',
          permissoesNegadas: opcoes.negadas ?? [],
        },
      ],
    }),
  );
}

/** Plano com os módulos dados (como a plataforma faria, em `comSistema`); devolve o id. */
export async function criarPlano(modulos: readonly Modulo[]): Promise<string> {
  const id = novoUuidV7();
  await banco.comSistema(async (tx) => {
    await tx.$executeRaw`
      insert into planos (id, codigo, nome, mensalidade) values (${id}::uuid, ${`plano-${id}`}, 'Plano', '99.90')`;
    for (const modulo of modulos) {
      await tx.$executeRaw`insert into plano_modulos (plano_id, modulo) values (${id}::uuid, ${modulo})`;
    }
  });
  return id;
}

/** Titular da assinatura: uma empresa ou um grupo (RN-23, D16). */
export type TitularDeTeste = { readonly organizacaoId: string } | { readonly grupoId: string };

export interface OpcoesDeAssinatura {
  /** Módulos do plano (os sempre ativos não precisam estar aqui). */
  readonly modulos: readonly Modulo[];
  readonly extras?: readonly Modulo[];
  /** "AAAA-MM-DD"; padrão 2020-01-01 (vigente hoje). */
  readonly de?: string;
  /** "AAAA-MM-DD" ou null (em aberto, o padrão). */
  readonly ate?: string | null;
}

/**
 * Plano + assinatura vigente (padrão: desde 2020, em aberto) para a empresa ou o grupo, gravados
 * em `comSistema` como a plataforma faria. Devolve o id da assinatura.
 */
export async function assinar(titular: TitularDeTeste, opcoes: OpcoesDeAssinatura): Promise<string> {
  const id = novoUuidV7();
  const planoId = await criarPlano(opcoes.modulos);
  const criador = await criarUsuario();
  const organizacaoId = 'organizacaoId' in titular ? titular.organizacaoId : null;
  const grupoId = 'grupoId' in titular ? titular.grupoId : null;
  const extras = [...(opcoes.extras ?? [])];
  await banco.comSistema(
    async (tx) => tx.$executeRaw`
      insert into assinaturas_plataforma
        (id, organizacao_id, grupo_id, plano_id, mensalidade, modulos_extra, vigente_de, vigente_ate, criada_por)
      values (${id}::uuid, ${organizacaoId}::uuid, ${grupoId}::uuid, ${planoId}::uuid, '99.90', ${extras}::text[],
              ${opcoes.de ?? '2020-01-01'}::date, ${opcoes.ate ?? null}::date, ${criador.id}::uuid)`,
  );
  return id;
}

/** Encerra a assinatura como a plataforma faria: vigente até anteontem. */
export async function encerrarAssinatura(assinaturaId: string): Promise<void> {
  await banco.comSistema(
    async (tx) => tx.$executeRaw`
      update assinaturas_plataforma set vigente_ate = current_date - 2 where id = ${assinaturaId}::uuid`,
  );
}

const CorpoErro = z.object({
  erro: z.object({
    codigo: z.string(),
    mensagem: z.string(),
    detalhes: z.record(z.string(), z.unknown()),
    requestId: z.string(),
  }),
});

export function erroDe(resposta: Response): z.infer<typeof CorpoErro>['erro'] {
  return CorpoErro.parse(resposta.body).erro;
}

/** O erro sem o `requestId` (que muda a cada requisição): para comparar respostas. */
export function erroSemRequestId(resposta: Response): Omit<z.infer<typeof CorpoErro>['erro'], 'requestId'> {
  const { codigo, mensagem, detalhes } = erroDe(resposta);
  return { codigo, mensagem, detalhes };
}

export function cookiesDe(resposta: Response): string[] {
  const brutos: unknown = resposta.headers['set-cookie'];
  return z.array(z.string()).parse(brutos ?? []);
}

/** O cabeçalho Set-Cookie inteiro do cookie `nome` (com atributos). */
export function cookie(resposta: Response, nome: string): string {
  const encontrado = cookiesDe(resposta).find((linha) => linha.startsWith(`${nome}=`));
  if (encontrado === undefined) throw new Error(`cookie ${nome} ausente`);
  return encontrado;
}

export function valorDoCookie(resposta: Response, nome: string): string {
  const [par = ''] = cookie(resposta, nome).split(';');
  return decodeURIComponent(par.slice(nome.length + 1));
}

export interface SessaoWeb {
  readonly sid: string;
  readonly csrf: string;
  readonly me: z.infer<typeof MeComCsrfSchema>;
}

export async function tentarLogin(app: Express, email: string, senha: string = SENHA): Promise<Response> {
  return request(app).post(`${PREFIXO}/login`).send({ email, senha });
}

/** Login que precisa dar certo: devolve o cookie `sid`, o token CSRF e o corpo validado pelo contrato. */
export async function entrar(app: Express, email: string): Promise<SessaoWeb> {
  const resposta = await tentarLogin(app, email);
  if (resposta.status !== 200) {
    throw new Error(`login falhou: ${String(resposta.status)} ${JSON.stringify(resposta.body)}`);
  }
  const me = z.object({ dados: MeComCsrfSchema }).parse(resposta.body).dados;
  return { sid: valorDoCookie(resposta, 'sid'), csrf: me.csrfToken, me };
}

export async function lerMe(app: Express, sid: string): Promise<Response> {
  return request(app).get(`${PREFIXO}/me`).set('Cookie', `sid=${sid}`);
}

export async function trocar(app: Express, sessao: SessaoWeb, organizacaoId: string): Promise<Response> {
  return request(app)
    .post(`${PREFIXO}/trocar-organizacao`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .send({ organizacaoId });
}

export async function sair(app: Express, sessao: SessaoWeb, chave: string): Promise<Response> {
  return request(app)
    .post(`${PREFIXO}/logout`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', chave)
    .send({});
}

export const MeResposta = z.object({ dados: MeComCsrfSchema });

export interface LinhaSessao {
  readonly id: string;
  readonly tokenHash: string;
  readonly organizacaoAtivaId: string | null;
  readonly ultimoUsoEm: Date;
  readonly expiraEm: Date;
  readonly criadaEm: Date;
  readonly revogadaEm: Date | null;
}

/** As sessões do usuário, da mais nova para a mais antiga. */
export async function sessoesDo(usuarioId: string): Promise<LinhaSessao[]> {
  return banco.comSistema(async (tx) =>
    tx.sessao.findMany({
      where: { usuarioId },
      orderBy: { criadaEm: 'desc' },
      select: {
        id: true,
        tokenHash: true,
        organizacaoAtivaId: true,
        ultimoUsoEm: true,
        expiraEm: true,
        criadaEm: true,
        revogadaEm: true,
      },
    }),
  );
}

export async function sessaoAtualDo(usuarioId: string): Promise<LinhaSessao> {
  const [sessao] = await sessoesDo(usuarioId);
  if (sessao === undefined) throw new Error('usuário sem sessão');
  return sessao;
}

export async function estadoDoUsuario(
  usuarioId: string,
): Promise<{ falhasLogin: number; bloqueadoAte: Date | null; ultimoLoginEm: Date | null }> {
  return banco.comSistema(async (tx) =>
    tx.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
      select: { falhasLogin: true, bloqueadoAte: true, ultimoLoginEm: true },
    }),
  );
}

export interface LinhaAuditoria {
  readonly organizacaoId: string | null;
  readonly entidadeTipo: string;
  readonly entidadeId: string | null;
  readonly antes: unknown;
  readonly depois: unknown;
  readonly ip: string | null;
  readonly requestId: string | null;
}

export async function auditoriasDo(usuarioId: string, acao: string): Promise<LinhaAuditoria[]> {
  return banco.comSistema(async (tx) =>
    tx.auditoriaLog.findMany({
      where: { usuarioId, acao },
      orderBy: { id: 'asc' },
      select: {
        organizacaoId: true,
        entidadeTipo: true,
        entidadeId: true,
        antes: true,
        depois: true,
        ip: true,
        requestId: true,
      },
    }),
  );
}

/** Suspende o vínculo do usuário com a empresa (como a empresa ou a plataforma fariam). */
export async function suspenderVinculo(organizacaoId: string, usuarioId: string): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.organizacaoUsuario.updateMany({ where: { organizacaoId, usuarioId }, data: { status: 'suspenso' } }),
  );
}

export async function mudarStatusDaEmpresa(organizacaoId: string, status: StatusEmpresa): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.organizacao.updateMany({ where: { id: organizacaoId }, data: { status } }),
  );
}

/** Grava `bloqueado_ate` (e opcionalmente `falhas_login`) direto no banco. */
export async function gravarBloqueio(usuarioId: string, ate: Date | null, falhas?: number): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.usuario.updateMany({
      where: { id: usuarioId },
      data: { bloqueadoAte: ate, ...(falhas === undefined ? {} : { falhasLogin: falhas }) },
    }),
  );
}
