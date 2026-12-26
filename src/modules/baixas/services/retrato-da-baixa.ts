import { encargosSugeridos } from '../../../domain/baixas/baixa-sugerida.js';
import type { Encargos } from '../../../domain/titulos/regra-de-encargos.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import { apararJustificativa } from '../../../shared/validators/justificativa.js';
import type { TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';
import type { BaixaConferida } from './itens-da-baixa.js';
import type { PedidoDeBaixas } from './pedido-de-baixas.js';

function emTexto({ multa, juros, desconto }: Encargos): Record<string, DadoAuditado> {
  return { multa: multa.paraDecimal(), juros: juros.paraDecimal(), desconto: desconto.paraDecimal() };
}

/** O que é igual em todas as parcelas da movimentação. */
export interface MovimentacaoAuditada {
  readonly pedido: Pick<PedidoDeBaixas, 'contaId' | 'descricao' | 'justificativa'>;
  readonly valor: Dinheiro;
  readonly quantidadeDeParcelas: number;
}

/** Uma parcela paga, o título dela e o aviso de cadastro alterado dele (D79). */
export interface ParcelaAuditada extends BaixaConferida {
  readonly titulo: TituloParaBaixa;
  readonly cadastroAlterado: boolean;
}

/**
 * `depois` da auditoria da baixa, um por parcela (D82 j): encargo diferente do sugerido é ajuste e fica aqui
 * (D70 c). A justificativa, se veio, fica em todas, como a exigência a guarda (D89).
 */
export function retratoDaBaixa(
  { pedido, valor, quantidadeDeParcelas }: MovimentacaoAuditada,
  { titulo, parcela, baixa, cadastroAlterado }: ParcelaAuditada,
): Record<string, DadoAuditado> {
  const { contaId, descricao } = pedido;
  const { data, alocacao } = baixa;
  const justificativa = apararJustificativa(pedido.justificativa);
  return {
    tituloId: titulo.id,
    parcelaId: parcela.id,
    contaId,
    dataEfetiva: data.paraTexto(),
    aprovadoEm: titulo.aprovadoEm?.toISOString() ?? null,
    cadastroAlterado,
    valorPago: baixa.valorPago.paraDecimal(),
    principal: alocacao.principal.paraDecimal(),
    encargosSugeridos: emTexto(encargosSugeridos(parcela, { principal: alocacao.principal, data })),
    encargosInformados: emTexto(alocacao),
    valorDaMovimentacao: valor.paraDecimal(),
    quantidadeDeParcelas,
    ...(descricao === undefined ? {} : { descricao }),
    ...(justificativa === '' ? {} : { justificativa }),
  };
}
