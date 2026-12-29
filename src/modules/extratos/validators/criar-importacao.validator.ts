import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /importacoes`. Sem mapeamento, o arquivo é lido como OFX; o CSV entra na S7.5. */
export interface EntradaCriarImportacao {
  readonly contaId: string;
  readonly arquivoId: string;
}

export class CriarImportacaoValidator extends ValidadorEntrada<EntradaCriarImportacao> {
  protected readonly schema = z
    .object({
      contaId: UuidSchema.describe('Conta ativa que recebe o extrato; caixa não serve'),
      arquivoId: UuidSchema.describe('Arquivo OFX da categoria extrato, já confirmado em /arquivos'),
    })
    .strict();
}
