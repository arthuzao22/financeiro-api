import { z } from 'zod';
import { MODULOS_CONTRATAVEIS } from '../../../domain/permissoes/modulos.js';
import { DinheiroSchema, textoDeCadastro } from '../../../shared/validators/schemas-comuns.js';

/** Teto técnico do nome do plano. */
const TAMANHO_MAXIMO_NOME = 100;
/** Quantos módulos cabem numa lista (os contratáveis, com folga para repetição). */
const MAXIMO_DE_MODULOS = 50;

/** Nome do plano: aparado, não vazio, sem caractere de controle. */
export const NomeDoPlanoSchema = textoDeCadastro(TAMANHO_MAXIMO_NOME);

/** Mensalidade de tabela do plano (≥ 0, até 2 casas), já como `Dinheiro`. */
export const MensalidadeDoPlanoSchema = DinheiroSchema;

/**
 * Módulos que o plano inclui: só os contratáveis (sem os sempre ativos e sem `assinaturas`). Outro
 * código → 400 `validacao`. Repetição e ordem não importam (o domínio normaliza).
 */
export const ModulosDoPlanoSchema = z
  .array(z.enum(MODULOS_CONTRATAVEIS))
  .max(MAXIMO_DE_MODULOS)
  .describe('Módulos contratáveis do plano; os sempre ativos entram em toda empresa e não são gravados');
