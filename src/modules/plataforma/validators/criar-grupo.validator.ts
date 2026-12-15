import { z } from 'zod';
import { textoDeCadastro, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';

/** Teto técnico do nome do grupo (o mesmo dos nomes de cadastro). */
const TAMANHO_MAXIMO_NOME = 150;

/** `POST /plataforma/grupos`: o grupo nasce ativo, com a titular (ativa e sem grupo) dentro. */
export interface EntradaCriarGrupo {
  readonly nome: string;
  readonly titularOrganizacaoId: string;
}

export class CriarGrupoValidator extends ValidadorEntrada<EntradaCriarGrupo> {
  protected readonly schema = z
    .object({
      nome: textoDeCadastro(TAMANHO_MAXIMO_NOME),
      titularOrganizacaoId: UuidSchema.describe('Empresa titular: ativa e sem grupo'),
    })
    .strict();
}
