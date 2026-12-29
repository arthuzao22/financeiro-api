import { z } from 'zod';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** `POST /importacoes`. Com `mapeamentoId` o arquivo é lido como CSV; sem ele, como OFX. */
export interface EntradaCriarImportacao {
  readonly contaId: string;
  readonly arquivoId: string;
  readonly mapeamentoId?: string | undefined;
}

export class CriarImportacaoValidator extends ValidadorEntrada<EntradaCriarImportacao> {
  protected readonly schema = z
    .object({
      contaId: UuidSchema.describe('Conta ativa que recebe o extrato; caixa não serve'),
      arquivoId: UuidSchema.describe('Arquivo da categoria extrato, já confirmado em /arquivos'),
      mapeamentoId: UuidSchema.optional().describe(
        'Modelo de /mapeamentos-csv, ativo, desta conta ou geral: o arquivo é CSV. Sem ele, o arquivo é OFX',
      ),
    })
    .strict();
}
