import type { TipoDeChavePix } from './chave-pix.js';

/** Tipos de conta aceitos para receber ou pagar. */
export const TIPOS_DE_CONTA = ['corrente', 'poupanca', 'pagamento'] as const;
export type TipoDeConta = (typeof TIPOS_DE_CONTA)[number];

/**
 * Conta e chave Pix de uma pessoa (uma de cada; o titular é a própria pessoa). Banco, agência,
 * conta e tipo de conta andam juntos; tipo e chave Pix também; pelo menos um dos dois grupos vem
 * preenchido. Guardado só cifrado (`pessoas.dados_bancarios_cifrados`).
 */
export interface DadosBancarios {
  /** Código COMPE de 3 dígitos. */
  readonly banco: string | null;
  readonly agencia: string | null;
  readonly conta: string | null;
  readonly tipoConta: TipoDeConta | null;
  readonly tipoChavePix: TipoDeChavePix | null;
  /** Normalizada pela `ChavePix`. */
  readonly chavePix: string | null;
}

/**
 * JSON com as chaves sempre na mesma ordem: é o texto cifrado e o que se compara para saber se
 * os dados mudaram (o texto cifrado muda a cada cifragem, por causa do IV).
 */
export function paraJsonCanonico(dados: DadosBancarios): string {
  return JSON.stringify({
    banco: dados.banco,
    agencia: dados.agencia,
    conta: dados.conta,
    tipoConta: dados.tipoConta,
    tipoChavePix: dados.tipoChavePix,
    chavePix: dados.chavePix,
  });
}
