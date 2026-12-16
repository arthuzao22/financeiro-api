import { z } from 'zod';
import { ErroValidacao } from '../shared/errors/index.js';

const PORTA_PADRAO = 3333;
const TAMANHO_MINIMO_SEGREDO = 32;
const REQUISICOES_POR_MINUTO = 300;
const TAMANHO_MINIMO_SENHA_BANCO = 24;
const MAXIMO_DE_PROXIES = 5;
/** Usuário de login da API e do worker: membro de zflow_app, sujeito ao RLS. */
export const USUARIO_DA_APLICACAO_PADRAO = 'zflow_api';

/** 32 bytes em base64 (44 caracteres com o `=` final); a conferência dos bytes fica na cifra. */
const ChaveDeCifra = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9+/]{43}=?$/, 'Esperado: 32 bytes em base64');

const EsquemaEnv = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(PORTA_PADRAO),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url(),
  DATABASE_URL_MIGRACAO: z.url().optional(),
  /** Sem DATABASE_URL: a URL da aplicação sai da de migração com este usuário e senha (Render). */
  APP_DB_USUARIO: z
    .string()
    .regex(/^[a-z_][a-z0-9_]{0,62}$/)
    .default(USUARIO_DA_APLICACAO_PADRAO),
  APP_DB_SENHA: z.string().min(TAMANHO_MINIMO_SENHA_BANCO).optional(),
  /** Quantos proxies na frente da API (Render: 1). Define `trust proxy` para o IP real do cliente. */
  PROXIES_CONFIAVEIS: z.coerce.number().int().min(0).max(MAXIMO_DE_PROXIES).default(0),
  /** Origem do painel zflow-web (CORS e cookie de sessão). */
  WEB_ORIGEM: z.url().default('http://localhost:5173'),
  COOKIE_SEGREDO: z.string().min(TAMANHO_MINIMO_SEGREDO),
  SMTP_URL: z.url().optional(),
  EMAIL_REMETENTE: z.string().min(1).default('ZFlow <nao-responda@zflow.dev>'),
  /** Rate limit global por sessão ou IP. */
  LIMITE_REQUISICOES_POR_MINUTO: z.coerce.number().int().positive().default(REQUISICOES_POR_MINUTO),
  /** Sem DSN, erros e alertas vão só para o log (`alerta: true`). */
  SENTRY_DSN: z.url().optional(),
  /** Store privado do Vercel Blob. Sem ele, as rotas de arquivo respondem 503. */
  BLOB_READ_WRITE_TOKEN: z.string().min(1).optional(),
  /**
   * Rate limit e adaptador do Socket.IO (estado efêmero). Obrigatória em produção; sem ela
   * (dev e testes), tudo fica em memória.
   */
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),
  /**
   * Chave da cifra dos segredos dos provedores, como o Asaas (AES-256-GCM, 32 bytes em base64).
   * A anterior só decifra, durante a troca da chave.
   */
  INTEGRACOES_CHAVE_CIFRA: ChaveDeCifra.optional(),
  INTEGRACOES_CHAVE_CIFRA_ANTERIOR: ChaveDeCifra.optional(),
  /**
   * Chave da cifra do segredo TOTP do 2FA do admin da plataforma (AES-256-GCM, 32 bytes em
   * base64). Obrigatória em produção. A anterior só decifra, durante a troca da chave.
   */
  SEGUNDO_FATOR_CHAVE_CIFRA: ChaveDeCifra.optional(),
  SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR: ChaveDeCifra.optional(),
  /**
   * Chave da cifra dos dados bancários e Pix das pessoas (AES-256-GCM, 32 bytes em base64).
   * Obrigatória em produção. A anterior só decifra, durante a troca da chave.
   */
  CADASTROS_CHAVE_CIFRA: ChaveDeCifra.optional(),
  CADASTROS_CHAVE_CIFRA_ANTERIOR: ChaveDeCifra.optional(),
});

export type ValoresEnv = z.infer<typeof EsquemaEnv>;

/**
 * Sem elas a API até subiria, mas e-mail iria para o log, o rate limit não valeria entre
 * instâncias e o 2FA do admin da plataforma e os dados bancários das pessoas não teriam como
 * guardar o segredo.
 */
const OBRIGATORIAS_EM_PRODUCAO = [
  'SMTP_URL',
  'REDIS_URL',
  'SEGUNDO_FATOR_CHAVE_CIFRA',
  'CADASTROS_CHAVE_CIFRA',
] as const satisfies readonly (keyof ValoresEnv)[];

/** Pares chave atual e anterior (rotação) das cifras AES-256-GCM. */
const PARES_DE_CHAVES_DE_CIFRA = [
  ['INTEGRACOES_CHAVE_CIFRA', 'INTEGRACOES_CHAVE_CIFRA_ANTERIOR'],
  ['SEGUNDO_FATOR_CHAVE_CIFRA', 'SEGUNDO_FATOR_CHAVE_CIFRA_ANTERIOR'],
  ['CADASTROS_CHAVE_CIFRA', 'CADASTROS_CHAVE_CIFRA_ANTERIOR'],
] as const satisfies readonly (readonly [keyof ValoresEnv, keyof ValoresEnv])[];

/** Par (atual, anterior) de uma cifra AES-256-GCM, pelos nomes das variáveis. */
export type ParDeChaves = (typeof PARES_DE_CHAVES_DE_CIFRA)[number];

/**
 * DATABASE_URL explícita vence. Sem ela, troca usuário e senha da URL de migração pelos da
 * aplicação: o host e o banco são os mesmos, só muda quem conecta (e o RLS passa a valer).
 */
export function urlDaAplicacao(fonte: NodeJS.ProcessEnv): string | undefined {
  const { DATABASE_URL, DATABASE_URL_MIGRACAO, APP_DB_SENHA, APP_DB_USUARIO } = fonte;
  if (DATABASE_URL !== undefined && DATABASE_URL !== '') return DATABASE_URL;
  if (DATABASE_URL_MIGRACAO === undefined || APP_DB_SENHA === undefined) return undefined;
  const url = new URL(DATABASE_URL_MIGRACAO);
  url.username = APP_DB_USUARIO ?? USUARIO_DA_APLICACAO_PADRAO;
  url.password = APP_DB_SENHA;
  return url.toString();
}

/** Variáveis de ambiente validadas na subida. Se faltar algo, a API não inicia. */
export class Env {
  private constructor(readonly valores: ValoresEnv) {}

  static carregar(bruta: NodeJS.ProcessEnv): Env {
    const fonte = Env.semVazias(bruta);
    const resultado = EsquemaEnv.safeParse({ ...fonte, DATABASE_URL: urlDaAplicacao(fonte) });
    if (!resultado.success) throw ErroValidacao.deZod(resultado.error);
    const { NODE_ENV } = resultado.data;
    if (NODE_ENV === 'production') Env.exigirEmProducao(resultado.data);
    Env.conferirChavesDeCifra(resultado.data);
    return new Env(resultado.data);
  }

  /** Variável vazia vale como não definida (o painel do Render cria opcionais com valor ""). */
  private static semVazias(fonte: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return Object.fromEntries(
      Object.entries(fonte).filter(([, valor]) => valor !== undefined && valor.trim() !== ''),
    );
  }

  private static exigirEmProducao(valores: ValoresEnv): void {
    const faltando = OBRIGATORIAS_EM_PRODUCAO.filter((nome) => valores[nome] === undefined);
    const campos: { caminho: string; mensagem: string }[] = faltando.map((caminho) => ({
      caminho,
      mensagem: 'Obrigatória em produção',
    }));
    // Sem WEB_ORIGEM o padrão é o localhost do Vite: em produção o painel precisa ser https.
    if (new URL(valores.WEB_ORIGEM).protocol !== 'https:') {
      campos.push({ caminho: 'WEB_ORIGEM', mensagem: 'Em produção, a origem do painel precisa ser https' });
    }
    if (campos.length === 0) return;
    throw new ErroValidacao('validacao', campos);
  }

  /** A anterior só faz sentido com a atual, e nunca igual a ela (a rotação não andaria). */
  private static conferirChavesDeCifra(valores: ValoresEnv): void {
    const campos = PARES_DE_CHAVES_DE_CIFRA.flatMap((par) => Env.conferirPar(valores, par));
    if (campos.length === 0) return;
    throw new ErroValidacao('validacao', campos);
  }

  private static conferirPar(
    valores: ValoresEnv,
    [nomeAtual, nomeAnterior]: ParDeChaves,
  ): { caminho: string; mensagem: string }[] {
    const atual = valores[nomeAtual];
    const anterior = valores[nomeAnterior];
    if (anterior === undefined) return [];
    const semPreenchimento = (chave: string): string => chave.replace(/=+$/, '');
    if (atual !== undefined && semPreenchimento(atual) !== semPreenchimento(anterior)) return [];
    const mensagem = atual === undefined ? `Exige ${nomeAtual}` : 'Igual à chave atual';
    return [{ caminho: nomeAnterior, mensagem }];
  }

  ehProducao(): boolean {
    return this.valores.NODE_ENV === 'production';
  }

  urlDeMigracao(): string {
    return this.valores.DATABASE_URL_MIGRACAO ?? this.valores.DATABASE_URL;
  }
}
