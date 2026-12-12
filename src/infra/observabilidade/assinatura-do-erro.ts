import { AppError } from '../../shared/errors/index.js';

/**
 * O que se pode guardar ou enviar de um erro sem vazar dado: o nome da classe e o código
 * (`AppError.codigo`, código do Prisma `P2002` ou SQLSTATE do Postgres). Nunca a mensagem,
 * que pode trazer valores da consulta, documentos ou dados bancários.
 */
export interface AssinaturaDoErro {
  readonly nome: string;
  readonly codigo: string | null;
}

const ERRO_DESCONHECIDO = 'ErroDesconhecido';
/** Prisma (`P2002`) ou SQLSTATE do Postgres (`23505`). */
const FORMATO_CODIGO_BANCO = /^(P\d{4}|[0-9A-Z]{5})$/;
const NOMES_DE_ERRO_DE_BANCO = /^(Prisma|DriverAdapterError$|DatabaseError$)/;

function codigoDe(erro: unknown): string | null {
  if (erro instanceof AppError) return erro.codigo;
  if (typeof erro !== 'object' || erro === null || !('code' in erro)) return null;
  return typeof erro.code === 'string' ? erro.code : null;
}

export function assinaturaDoErro(erro: unknown): AssinaturaDoErro {
  const nome = erro instanceof Error ? erro.name : ERRO_DESCONHECIDO;
  return { nome, codigo: codigoDe(erro) };
}

/** Texto curto: `Nome` ou `Nome:codigo`, cortado em `limite` caracteres. */
export function resumoDoErro(erro: unknown, limite: number): string {
  const { nome, codigo } = assinaturaDoErro(erro);
  return (codigo === null ? nome : `${nome}:${codigo}`).slice(0, limite);
}

/** Erro do Prisma ou do driver `pg`: a mensagem pode conter valores da consulta. */
export function ehErroDeBanco(erro: unknown): boolean {
  const { nome, codigo } = assinaturaDoErro(erro);
  if (erro instanceof AppError) return false;
  return NOMES_DE_ERRO_DE_BANCO.test(nome) || (codigo !== null && FORMATO_CODIGO_BANCO.test(codigo));
}
