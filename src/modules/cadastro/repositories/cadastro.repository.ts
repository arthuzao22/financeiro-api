import { z } from 'zod';
import { MARCADOR_SENHA_INUTILIZAVEL } from '../../../domain/autenticacao/politica-de-senha.js';
import { FUSO_PADRAO } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';

/** Empresa do autocadastro: nasce `pendente`, origem `auto`, sem grupo e sem aprovação. */
export interface EmpresaDoCadastro {
  readonly id: string;
  readonly razaoSocial: string;
  readonly nomeFantasia: string;
  /** Normalizado pelo `Documento`. */
  readonly documento: string;
  readonly telefone: string | null;
  readonly uf: string | null;
}

/** Usuário "zerado" do autocadastro: sem senha (marcador `'!'`) até confirmar o e-mail. */
export interface UsuarioDoCadastro {
  readonly id: string;
  readonly nome: string;
  readonly email: string;
}

/** O vínculo próprio do autocadastro: `admin_empresa` ativo, o primeiro e único da empresa. */
export interface VinculoDoCadastro {
  readonly id: string;
  readonly organizacaoId: string;
  readonly usuarioId: string;
}

/** Senha inutilizável do autocadastro (o login recusa sem chamar o Argon2). */
const SENHA_DO_CADASTRO = `${MARCADOR_SENHA_INUTILIZAVEL}cadastro`;
const PAPEL_DO_ADMIN = 'admin_empresa';

const LinhasId = z.array(z.object({ id: z.uuid() }));
const LinhasNome = z.array(z.object({ nome_fantasia: z.string() }));

/**
 * Autocadastro (`docs/02` §5.4). A gravação roda em `comTenant` com os ids novos (empresa e
 * usuário) no contexto: o RLS só aceita a empresa `pendente`/`auto` com o id do contexto, o
 * usuário com o próprio id e "zerado", e o vínculo próprio ativo como o único da empresa. As
 * leituras do worker (empresa pendente, admins da plataforma) rodam em `comSistema`.
 */
export class CadastroRepository {
  /** Id da conta com o e-mail (citext), por `auth_usuario_por_email` (vale em qualquer contexto). */
  async contaDoEmail(tx: Tx, email: string): Promise<string | null> {
    const linhas = await tx.$queryRaw<unknown[]>`SELECT id FROM auth_usuario_por_email(${email}::citext)`;
    const [linha] = LinhasId.parse(linhas);
    return linha?.id ?? null;
  }

  /**
   * `false` se o documento já é de uma empresa não rejeitada (índice parcial
   * `organizacoes_documento_uk`; o predicado repetido no `ON CONFLICT` é obrigatório).
   */
  async criarEmpresa(tx: Tx, empresa: EmpresaDoCadastro): Promise<boolean> {
    const inseridas = await tx.$executeRaw`
      INSERT INTO organizacoes (id, razao_social, nome_fantasia, documento, telefone, uf, fuso,
                                status, origem_cadastro)
      VALUES (${empresa.id}::uuid, ${empresa.razaoSocial}, ${empresa.nomeFantasia}, ${empresa.documento},
              ${empresa.telefone}, ${empresa.uf}, ${FUSO_PADRAO}, 'pendente', 'auto')
      ON CONFLICT (documento) WHERE status <> 'rejeitada' DO NOTHING`;
    return inseridas === 1;
  }

  /** Sem `skipDuplicates`: e-mail criado no meio do caminho (corrida) sai como 23505 e desfaz tudo. */
  async criarUsuario(tx: Tx, usuario: UsuarioDoCadastro): Promise<void> {
    await tx.usuario.createMany({ data: [{ ...usuario, senhaHash: SENHA_DO_CADASTRO }] });
  }

  async criarVinculo(tx: Tx, vinculo: VinculoDoCadastro): Promise<void> {
    await tx.organizacaoUsuario.createMany({
      data: [
        { ...vinculo, papel: PAPEL_DO_ADMIN, status: 'ativo', permissoesExtra: [], permissoesNegadas: [] },
      ],
    });
  }

  /** Nome fantasia da empresa se ela ainda é um autocadastro `pendente`; null senão (`comSistema`). */
  async nomeDoCadastroPendente(tx: Tx, organizacaoId: string): Promise<string | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT nome_fantasia FROM organizacoes
       WHERE id = ${organizacaoId}::uuid AND status = 'pendente' AND origem_cadastro = 'auto'`;
    const [linha] = LinhasNome.parse(linhas);
    return linha?.nome_fantasia ?? null;
  }

  /** Admins da plataforma com a conta ativa (`comSistema`), em ordem de id. */
  async adminsDaPlataforma(tx: Tx): Promise<string[]> {
    const admins = await tx.usuario.findMany({
      where: { adminPlataforma: true, ativo: true },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    return admins.map((admin) => admin.id);
  }
}
