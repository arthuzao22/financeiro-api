import { pino, type DestinationStream, type Logger } from 'pino';

/**
 * Campos sensíveis do ZFlow: credenciais, documentos e dados bancários.
 * Redigidos na raiz do objeto logado e até dois níveis abaixo.
 */
const CAMPOS_SENSIVEIS = [
  // Credenciais e sessão
  'senha',
  'senhaAtual',
  'novaSenha',
  'token',
  'csrfToken',
  'segredo',
  // Provedores (Asaas e futuros): chaves e tokens, em claro ou cifrados
  'apiKey',
  'accessToken',
  'refreshToken',
  'clientSecret',
  'webhookToken',
  'segredoCifrado',
  // Documentos de pessoas e empresas
  'documento',
  'cpf',
  'cnpj',
  'cpfCnpj',
  // Dados bancários e Pix
  'banco',
  'agencia',
  'conta',
  'numeroConta',
  'digitoConta',
  'chavePix',
  'dadosBancarios',
];

/** Campos que nunca podem aparecer em log (docs/02, segurança). */
const CAMPOS_REDIGIDOS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'req.headers["asaas-access-token"]',
  'res.headers["set-cookie"]',
  ...CAMPOS_SENSIVEIS.flatMap((campo) => [campo, `*.${campo}`, `*.*.${campo}`]),
];

/** `destino` só nos testes; sem ele, o log vai para a saída padrão. */
export function criarLogger(nivel: string, destino?: DestinationStream): Logger {
  const opcoes = { level: nivel, redact: { paths: CAMPOS_REDIGIDOS, censor: '[redigido]' } };
  return destino === undefined ? pino(opcoes) : pino(opcoes, destino);
}

export type { Logger };
