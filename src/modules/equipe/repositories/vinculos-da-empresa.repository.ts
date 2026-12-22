import { z } from 'zod';
import {
  PAPEIS,
  permissoesDaEmpresa,
  type Papel,
  type PermissaoDaEmpresa,
} from '../../../domain/permissoes/catalogo.js';
import type { Tx } from '../../../infra/db/banco.js';

/** Um vínculo da empresa, sem e-mail nem outro dado pessoal além do nome. */
export interface VinculoDaEmpresa {
  readonly usuarioId: string;
  /** null no convidado: o RLS de `usuarios` o esconde da empresa. */
  readonly nome: string | null;
  readonly papel: Papel;
  /** Vínculo `ativo` e conta do usuário ativa. */
  readonly ativo: boolean;
  readonly permissoesExtra: readonly PermissaoDaEmpresa[];
  readonly permissoesNegadas: readonly PermissaoDaEmpresa[];
}

const LinhasDoVinculo = z.array(
  z.object({
    usuario_id: z.uuid(),
    nome: z.string().nullable(),
    papel: z.enum(PAPEIS),
    ativo: z.boolean(),
    permissoes_extra: z.array(z.string()),
    permissoes_negadas: z.array(z.string()),
  }),
);

/** Todos os vínculos da empresa ativa numa consulta só, para os outros módulos (`comTenant`). */
export class VinculosDaEmpresaRepository {
  async listar(tx: Tx, organizacaoId: string): Promise<VinculoDaEmpresa[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ou.usuario_id, u.nome, ou.papel, (ou.status = 'ativo' AND coalesce(u.ativo, false)) AS ativo,
             ou.permissoes_extra, ou.permissoes_negadas
        FROM organizacao_usuarios ou
        LEFT JOIN usuarios u ON u.id = ou.usuario_id
       WHERE ou.organizacao_id = ${organizacaoId}::uuid
       ORDER BY ou.usuario_id`;
    return LinhasDoVinculo.parse(linhas).map((linha) => ({
      usuarioId: linha.usuario_id,
      nome: linha.nome,
      papel: linha.papel,
      ativo: linha.ativo,
      permissoesExtra: permissoesDaEmpresa(linha.permissoes_extra),
      permissoesNegadas: permissoesDaEmpresa(linha.permissoes_negadas),
    }));
  }
}
