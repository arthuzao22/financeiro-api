import { pino, type DestinationStream, type Logger } from 'pino';

/**
 * Campos sensíveis do ZFlow: credenciais, documentos e dados bancários.
 * Redigidos na raiz do objeto logado e até dois níveis abaixo; o `Auditor` mascara os mesmos
 * em `antes`/`depois`.
 */
export const CAMPOS_SENSIVEIS: readonly string[] = [
  // Credenciais e sessão
  'senha',
  'senhaAtual',
  'novaSenha',
  'token',
  'csrfToken',
  'segredo',
  'segredoTotp',
  'codigos',
  'tokenHash',
  'senhaHash',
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
  'dadosBancariosCifrados',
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

/** Texto que substitui o valor de um campo sensível (log e auditoria). */
export const VALOR_REDIGIDO = '[redigido]';

/** `destino` só nos testes; sem ele, o log vai para a saída padrão. */
export function criarLogger(nivel: string, destino?: DestinationStream): Logger {
  const opcoes = { level: nivel, redact: { paths: CAMPOS_REDIGIDOS, censor: VALOR_REDIGIDO } };
  return destino === undefined ? pino(opcoes) : pino(opcoes, destino);
}

export type { Logger };
