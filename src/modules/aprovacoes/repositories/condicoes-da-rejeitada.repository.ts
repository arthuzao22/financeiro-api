import { z } from 'zod';
import { montarRegra, type RegraDeAprovacao } from '../../../domain/aprovacoes/regra-de-aprovacao.js';
import { PAPEIS } from '../../../domain/permissoes/catalogo.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { TituloDaSolicitacao } from './solicitacoes.repository.js';

const Limite = z
  .string()
  .nullable()
  .transform((valor) => (valor === null ? null : Dinheiro.deTexto(valor)));

/** O `regra_snapshot` inteiro (`retratoDaSolicitacao`), com as condições de quando a solicitação abriu. */
const RetratoCompleto = z.object({
  id: z.uuid(),
  nome: z.string(),
  valorMinimo: Limite,
  valorMaximo: Limite,
  categoriaIds: z.array(z.uuid()),
  centroDeCustoIds: z.array(z.uuid()),
  niveis: z.array(
    z.object({
      ordem: z.number().int(),
      aprovacoesMinimas: z.number().int(),
      usuarioIds: z.array(z.uuid()),
      papel: z.enum(PAPEIS).nullable(),
    }),
  ),
});
const LinhasDoRetrato = z.array(
  z.object({ status: z.literal('rejeitada'), regra_snapshot: RetratoCompleto }),
);

/**
 * Só títulos a pagar entram em aprovação; ativa, porque aqui valem as condições, não o estado de hoje.
 * Retrato que não monta é dado corrompido nosso (500), não a recusa 422 de quem cadastra a regra.
 */
function regraDoRetrato(retrato: z.infer<typeof RetratoCompleto>): RegraDeAprovacao {
  try {
    return montarRegra({ ...retrato, prioridade: 0, ativo: true, tipoTitulo: 'pagar' });
  } catch (causa) {
    throw new Error('Retrato da regra inválido na solicitação rejeitada.', { cause: causa });
  }
}

/** A regra da última rejeição, como era ao abrir a solicitação: a de hoje pode estar mudada ou desativada. */
export class CondicoesDaRejeitadaRepository {
  /**
   * Chame com o título travado em `rejeitado`: o banco garante que a última solicitação é a `rejeitada`
   * (fora o excesso de uma parcela, que não decide o título).
   * Falha fechada: última em outro status, ou sem retrato, é erro.
   */
  async daUltima(tx: Tx, { organizacaoId, tituloId }: TituloDaSolicitacao): Promise<RegraDeAprovacao> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT status, regra_snapshot FROM solicitacoes_aprovacao
       WHERE organizacao_id = ${organizacaoId}::uuid AND titulo_id = ${tituloId}::uuid
         AND parcela_id IS NULL
       ORDER BY numero DESC
       LIMIT 1`;
    const [ultima] = LinhasDoRetrato.parse(linhas);
    if (ultima === undefined) throw new Error('Título rejeitado sem solicitação de aprovação.');
    return regraDoRetrato(ultima.regra_snapshot);
  }
}
