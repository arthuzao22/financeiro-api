import { z } from 'zod';
import type { Tx } from '../../../infra/db/banco.js';

/** A pessoa do lembrete, na empresa. */
export interface PessoaDoLembrete {
  readonly organizacaoId: string;
  readonly usuarioId: string;
}

export interface DestinatarioDoLembrete {
  readonly email: string;
  /** Nome fantasia, como gravado: quem escreve o e-mail limpa. */
  readonly empresa: string;
}

const LinhasDeId = z.array(z.object({ id: z.uuid() }));
const LinhasDoDestinatario = z.array(z.object({ email: z.string(), empresa: z.string() }));

/** Leituras do resumo diário (S5.6e), em `comSistema`: o RLS não separa as empresas aqui. */
export class LembretesRepository {
  /** A única consulta entre empresas: só os ids das `ativa` com solicitação pendente. */
  async empresasComPendente(tx: Tx): Promise<string[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT o.id FROM organizacoes o
       WHERE o.status = 'ativa'
         AND EXISTS (SELECT 1 FROM solicitacoes_aprovacao s
                      WHERE s.organizacao_id = o.id AND s.status = 'pendente')
       ORDER BY o.id`;
    return LinhasDeId.parse(linhas).map(({ id }) => id);
  }

  async pendentesDa(tx: Tx, organizacaoId: string): Promise<string[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${organizacaoId}::uuid AND status = 'pendente'
       ORDER BY created_at, id`;
    return LinhasDeId.parse(linhas).map(({ id }) => id);
  }

  /** `null` sem vínculo com a empresa ou com ela fora de `ativa`. Não confere se a pessoa está ativa. */
  async destinatario(tx: Tx, pessoa: PessoaDoLembrete): Promise<DestinatarioDoLembrete | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT u.email, o.nome_fantasia AS empresa
        FROM organizacao_usuarios ou
        JOIN organizacoes o ON o.id = ou.organizacao_id
        JOIN usuarios u ON u.id = ou.usuario_id
       WHERE ou.organizacao_id = ${pessoa.organizacaoId}::uuid AND ou.usuario_id = ${pessoa.usuarioId}::uuid
         AND o.status = 'ativa'`;
    return LinhasDoDestinatario.parse(linhas)[0] ?? null;
  }
}
