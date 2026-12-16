import { z } from 'zod';
import { ErroValidacao } from '../../shared/errors/index.js';
import { Documento, type TipoDocumento } from '../valores/documento.js';

/** Tipos de chave Pix do Bacen. */
export const TIPOS_DE_CHAVE_PIX = ['cpf', 'cnpj', 'email', 'telefone', 'aleatoria'] as const;
export type TipoDeChavePix = (typeof TIPOS_DE_CHAVE_PIX)[number];

/** Teto do Bacen para a chave (o e-mail é a mais longa: 77 caracteres). */
export const TAMANHO_MAXIMO_CHAVE_PIX = 77;

/** Espaço, parênteses e hífen saem do telefone antes de conferir. */
const SEPARADORES_DO_TELEFONE = /[\s()-]/g;
/** Formato do Bacen: +55, DDD e número (fixo com 8 dígitos ou celular com 9). */
const FORMATO_TELEFONE = /^\+55\d{10,11}$/;
const FORMATO_ALEATORIA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** O mesmo `z.email()` do `EmailSchema`: um segundo regex de e-mail poderia divergir dele. */
const EmailDaChave = z.email();

/** A forma normalizada da chave, ou null quando ela não vale para o tipo. */
type Normalizador = (valor: string) => string | null;

function documentoDoTipo(tipo: TipoDocumento): Normalizador {
  return (valor) => {
    if (!Documento.ehValido(valor)) return null;
    const documento = Documento.criar(valor);
    return documento.tipo === tipo ? documento.valor : null;
  };
}

function email(valor: string): string | null {
  const normalizado = valor.trim().toLowerCase();
  if (normalizado.length > TAMANHO_MAXIMO_CHAVE_PIX) return null;
  return EmailDaChave.safeParse(normalizado).success ? normalizado : null;
}

function telefone(valor: string): string | null {
  const normalizado = valor.replace(SEPARADORES_DO_TELEFONE, '');
  return FORMATO_TELEFONE.test(normalizado) ? normalizado : null;
}

function aleatoria(valor: string): string | null {
  const normalizado = valor.trim().toLowerCase();
  return FORMATO_ALEATORIA.test(normalizado) ? normalizado : null;
}

/** Uma regra por tipo (sem `switch`): o tipo escolhe como a chave é conferida e normalizada. */
const NORMALIZADORES: Readonly<Record<TipoDeChavePix, Normalizador>> = {
  cpf: documentoDoTipo('cpf'),
  cnpj: documentoDoTipo('cnpj'),
  email,
  telefone,
  aleatoria,
};

/**
 * Chave Pix válida para o tipo, já normalizada: CPF e CNPJ sem máscara (o CNPJ pode ser
 * alfanumérico), e-mail em minúsculas, telefone `+55DDDNUMERO`, aleatória (EVP) em minúsculas.
 * Imutável. A chave é dado bancário: nunca vai para log nem auditoria.
 */
export class ChavePix {
  private constructor(
    readonly tipo: TipoDeChavePix,
    readonly valor: string,
  ) {}

  static criar(tipo: TipoDeChavePix, valor: string): ChavePix {
    const normalizado = NORMALIZADORES[tipo](valor);
    if (normalizado === null) throw new ErroValidacao('chave_pix_invalida');
    return new ChavePix(tipo, normalizado);
  }

  static ehValida(tipo: TipoDeChavePix, valor: string): boolean {
    return NORMALIZADORES[tipo](valor) !== null;
  }
}
