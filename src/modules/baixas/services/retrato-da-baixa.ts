import { encargosSugeridos } from '../../../domain/baixas/baixa-sugerida.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Encargos } from '../../../domain/titulos/regra-de-encargos.js';
import type { BaixaConferida } from './conferencia-da-baixa.js';

function emTexto({ multa, juros, desconto }: Encargos): Record<string, DadoAuditado> {
  return { multa: multa.paraDecimal(), juros: juros.paraDecimal(), desconto: desconto.paraDecimal() };
}

/** A baixa pronta para gravar, com o aviso de cadastro alterado (D79). */
export interface BaixaAGravar extends BaixaConferida {
  readonly cadastroAlterado: boolean;
}

/** `depois` da auditoria da baixa: encargo diferente do sugerido é ajuste e fica aqui (D70 c). */
export function retratoDaBaixa(conferida: BaixaAGravar): Record<string, DadoAuditado> {
  const { pedido, titulo, parcela, baixa, cadastroAlterado } = conferida;
  const { contaId, descricao } = pedido.entrada;
  const { data, alocacao } = baixa;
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
    ...(descricao === undefined ? {} : { descricao }),
  };
}
