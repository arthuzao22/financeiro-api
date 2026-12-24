import { z } from 'zod';
import {
  FUNCOES_DE_CATEGORIA,
  type FuncaoDaCategoria,
} from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import { NATUREZAS } from '../../../domain/plano-de-contas/natureza.js';
import type { Tx } from '../../../infra/db/banco.js';

export interface BuscaPorFuncao {
  readonly organizacaoId: string;
  readonly funcoes: readonly FuncaoDaCategoria[];
}

const LinhaDaCategoria = z.object({
  id: z.uuid(),
  funcao: z.enum(FUNCOES_DE_CATEGORIA),
  natureza: z.enum(NATUREZAS),
  analitica: z.boolean(),
  ativo: z.boolean(),
});
export type CategoriaDaFuncao = Readonly<z.infer<typeof LinhaDaCategoria>>;

/** As categorias dos lançamentos automáticos, uma por função na empresa (`categorias_funcao_uk`). */
export class CategoriasPorFuncaoRepository {
  /** `FOR SHARE` por id: ninguém desativa nem troca a função até o COMMIT. */
  async travar(tx: Tx, { organizacaoId, funcoes }: BuscaPorFuncao): Promise<CategoriaDaFuncao[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, funcao, natureza, analitica, ativo FROM categorias
       WHERE organizacao_id = ${organizacaoId}::uuid AND funcao = ANY(${[...funcoes]}::text[])
       ORDER BY id
         FOR SHARE`;
    return z.array(LinhaDaCategoria).parse(linhas);
  }
}
