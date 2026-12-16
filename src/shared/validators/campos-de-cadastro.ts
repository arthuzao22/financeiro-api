import { z } from 'zod';
import { textoDeCadastro } from './schemas-comuns.js';

const TAMANHO_MAXIMO_NOME = 100;

/**
 * Código de cadastro em árvore (linha e categoria do plano, centro de custo): começa com letra ou
 * dígito; até 40 caracteres (letras, dígitos, `.`, `_`, `-`). O desenho previa 20, mas o modelo
 * inicial tem códigos de linha maiores (`despesas_administrativas`, 24) e o GET precisa voltar no PUT.
 */
export const FORMATO_CODIGO_DE_CADASTRO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

export const CodigoDeCadastroSchema = z
  .string()
  .regex(
    FORMATO_CODIGO_DE_CADASTRO,
    'Use até 40 letras, dígitos, ".", "_" ou "-", começando por letra ou dígito',
  );

/** Nome de linha, categoria ou centro de custo (1 a 100). */
export const NomeDeCadastroSchema = textoDeCadastro(TAMANHO_MAXIMO_NOME);

/** PATCH: ao menos um campo além da `versao`. */
export function algumCampoAlemDaVersao(
  entrada: Readonly<Record<string, unknown>>,
  contexto: z.RefinementCtx,
): void {
  const campos = Object.entries(entrada).filter(
    ([chave, valor]) => chave !== 'versao' && valor !== undefined,
  );
  if (campos.length > 0) return;
  contexto.addIssue({ code: 'custom', message: 'Envie ao menos um campo para alterar', path: [] });
}

/** `?ativo=true|false`; sem o filtro, ativos e inativos. */
export const FiltroAtivoSchema = z
  .enum(['true', 'false'])
  .optional()
  .transform((valor) => (valor === undefined ? undefined : valor === 'true'))
  .describe('Sem o filtro, ativas e inativas');
