import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';
import type { CamposEditaveisDaOrganizacao } from '../validators/atualizar-organizacao.validator.js';

/** Dados da empresa que a API mostra (sem origem do cadastro nem aprovação, que são da plataforma). */
export interface DadosDaOrganizacao extends Readonly<CamposEditaveisDaOrganizacao> {
  readonly id: string;
  readonly documento: string;
  readonly status: string;
  readonly grupoId: string | null;
  readonly versao: number;
}

/** Só colunas editáveis pela própria empresa: nunca documento, status, grupo ou aprovação. */
export type AlteracaoDaOrganizacao = Readonly<Partial<CamposEditaveisDaOrganizacao>>;

/** Linhas do `SELECT ... FOR UPDATE` (SQL cru: o tipo do `$queryRaw` não é conferido). */
const LinhasTravadas = z.array(z.object({ id: z.uuid() }));

const CAMPOS = {
  id: true,
  razaoSocial: true,
  nomeFantasia: true,
  documento: true,
  email: true,
  telefone: true,
  cep: true,
  logradouro: true,
  numero: true,
  complemento: true,
  bairro: true,
  cidade: true,
  uf: true,
  fuso: true,
  status: true,
  grupoId: true,
  versao: true,
} as const;

/**
 * A empresa ativa, sempre em `comTenant` (o RLS deixa alterar só `id = app_org()`). O id vem do
 * `Ator`, nunca do corpo nem da URL.
 */
export class OrganizacoesRepository {
  async obter(tx: Tx, organizacaoId: string): Promise<DadosDaOrganizacao | null> {
    return tx.organizacao.findUnique({ where: { id: organizacaoId }, select: CAMPOS });
  }

  /** `SELECT ... FOR UPDATE` e a leitura: duas alterações simultâneas da empresa entram em fila. */
  async travar(tx: Tx, organizacaoId: string): Promise<DadosDaOrganizacao | null> {
    const linhas = LinhasTravadas.parse(
      await tx.$queryRaw<unknown[]>`SELECT id FROM organizacoes WHERE id = ${organizacaoId}::uuid FOR UPDATE`,
    );
    if (linhas.length === 0) return null;
    return this.obter(tx, organizacaoId);
  }

  /** Grava só as colunas da alteração e sobe a `versao`. */
  async atualizar(
    tx: Tx,
    organizacaoId: string,
    alteracao: AlteracaoDaOrganizacao,
  ): Promise<DadosDaOrganizacao> {
    return tx.organizacao.update({
      where: { id: organizacaoId },
      data: { ...alteracao, versao: { increment: 1 } },
      select: CAMPOS,
    });
  }
}
