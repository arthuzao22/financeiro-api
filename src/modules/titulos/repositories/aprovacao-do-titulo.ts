import { z } from 'zod';
import {
  STATUS_DA_SOLICITACAO,
  type StatusDaSolicitacao,
} from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';

/** A última solicitação de aprovação do título; a regra e os níveis vêm do retrato (D62 c). */
export interface DadosDaAprovacao {
  readonly status: StatusDaSolicitacao;
  readonly regra: { readonly id: string; readonly nome: string };
  readonly nivelAtual: number;
  readonly quantidadeDeNiveis: number;
  readonly abertaEm: Date;
}

export const LinhaDaAprovacao = z.object({
  status: z.enum(STATUS_DA_SOLICITACAO),
  regra_id: z.uuid(),
  regra_nome: z.string(),
  nivel_atual: z.number().int(),
  quantidade_de_niveis: z.number().int(),
  aberta_em: z.date(),
});

export function aprovacaoDe(linha: z.infer<typeof LinhaDaAprovacao>): DadosDaAprovacao {
  return {
    status: linha.status,
    regra: { id: linha.regra_id, nome: linha.regra_nome },
    nivelAtual: linha.nivel_atual,
    quantidadeDeNiveis: linha.quantidade_de_niveis,
    abertaEm: linha.aberta_em,
  };
}
