import { z } from 'zod';
import {
  PAPEIS,
  permissoesDaEmpresa,
  type Papel,
  type PermissaoDaEmpresa,
} from '../../../domain/permissoes/catalogo.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';

/** Um vínculo da empresa, sem e-mail nem outro dado pessoal além do nome. */
export interface VinculoDaEmpresa {
  readonly usuarioId: string;
  /** null no convidado: o RLS de `usuarios` o esconde da empresa. */
  readonly nome: string | null;
  readonly papel: Papel;
  /** Vínculo `ativo` e conta do usuário ativa. */
  readonly ativo: boolean;
  /** Vínculo `suspenso` e conta do usuário ativa: volta se for reativado. */
  readonly suspenso: boolean;
  readonly permissoesExtra: readonly PermissaoDaEmpresa[];
  readonly permissoesNegadas: readonly PermissaoDaEmpresa[];
}

export interface ChaveDoVinculo {
  readonly organizacaoId: string;
  readonly usuarioId: string;
}

const LinhasDoVinculo = z.array(
  z.object({
    usuario_id: z.uuid(),
    nome: z.string().nullable(),
    papel: z.enum(PAPEIS),
    ativo: z.boolean(),
    suspenso: z.boolean(),
    permissoes_extra: z.array(z.string()),
    permissoes_negadas: z.array(z.string()),
  }),
);

function deLinha(linha: z.infer<typeof LinhasDoVinculo>[number]): VinculoDaEmpresa {
  return {
    usuarioId: linha.usuario_id,
    nome: linha.nome,
    papel: linha.papel,
    ativo: linha.ativo,
    suspenso: linha.suspenso,
    permissoesExtra: permissoesDaEmpresa(linha.permissoes_extra),
    permissoesNegadas: permissoesDaEmpresa(linha.permissoes_negadas),
  };
}

const LinhasDaEmpresa = z.array(z.object({ status: z.string() }));
const EMPRESA_ATIVA = 'ativa';

const SELECT_VINCULO = Prisma.sql`
      SELECT ou.usuario_id, u.nome, ou.papel, (ou.status = 'ativo' AND coalesce(u.ativo, false)) AS ativo,
             (ou.status = 'suspenso' AND coalesce(u.ativo, false)) AS suspenso,
             ou.permissoes_extra, ou.permissoes_negadas
        FROM organizacao_usuarios ou
        LEFT JOIN usuarios u ON u.id = ou.usuario_id`;

/**
 * Os vínculos de uma empresa, para os outros módulos: em `comTenant` ou, no worker, em `comSistema`, onde
 * o RLS não separa as empresas. Por isso toda consulta filtra `organizacao_id`.
 */
export class VinculosDaEmpresaRepository {
  async listar(tx: Tx, organizacaoId: string): Promise<VinculoDaEmpresa[]> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_VINCULO}
       WHERE ou.organizacao_id = ${organizacaoId}::uuid
       ORDER BY ou.usuario_id`;
    return LinhasDoVinculo.parse(linhas).map(deLinha);
  }

  /**
   * `FOR SHARE`: a equipe (`FOR NO KEY UPDATE`) só suspende ou troca o papel depois desta transação, e
   * várias leituras convivem. Leia depois, em outro comando.
   */
  async travar(tx: Tx, { organizacaoId, usuarioId }: ChaveDoVinculo): Promise<void> {
    await tx.$queryRaw<unknown[]>`
      SELECT id FROM organizacao_usuarios
       WHERE organizacao_id = ${organizacaoId}::uuid AND usuario_id = ${usuarioId}::uuid
         FOR SHARE`;
  }

  /**
   * A empresa está `ativa` agora? `FOR KEY SHARE`, a trava que a FK de qualquer gravação já pega: a suspensão
   * pela plataforma (`FOR UPDATE`) termina antes desta leitura ou espera esta transação. Não trocar por
   * `FOR SHARE`: o convite trava a empresa antes do vínculo, e a ordem inversa daria impasse.
   */
  async empresaAtiva(tx: Tx, organizacaoId: string): Promise<boolean> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT status FROM organizacoes WHERE id = ${organizacaoId}::uuid FOR KEY SHARE`;
    const [linha] = LinhasDaEmpresa.parse(linhas);
    return linha?.status === EMPRESA_ATIVA;
  }

  /** Como `empresaAtiva`, sem travar: pode mudar logo depois. */
  async empresaAtivaSemTrava(tx: Tx, organizacaoId: string): Promise<boolean> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT status FROM organizacoes WHERE id = ${organizacaoId}::uuid`;
    const [linha] = LinhasDaEmpresa.parse(linhas);
    return linha?.status === EMPRESA_ATIVA;
  }

  async obter(tx: Tx, { organizacaoId, usuarioId }: ChaveDoVinculo): Promise<VinculoDaEmpresa | null> {
    const linhas = await tx.$queryRaw<unknown[]>`${SELECT_VINCULO}
       WHERE ou.organizacao_id = ${organizacaoId}::uuid AND ou.usuario_id = ${usuarioId}::uuid`;
    const [linha] = LinhasDoVinculo.parse(linhas);
    return linha === undefined ? null : deLinha(linha);
  }
}
