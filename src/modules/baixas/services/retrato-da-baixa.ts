import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Encargos } from '../../../domain/titulos/regra-de-encargos.js';
import type { BaixaConferida } from './conferencia-da-baixa.js';

function emTexto({ multa, juros, desconto }: Encargos): Record<string, DadoAuditado> {
  return { multa: multa.paraDecimal(), juros: juros.paraDecimal(), desconto: desconto.paraDecimal() };
}

/** O que a regra da parcela calcula para o principal e a data desta baixa. */
function sugeridosPara({ parcela, baixa }: BaixaConferida): Encargos {
  const saldoAntes = parcela.valor.subtrair(parcela.valorBaixado);
  const pagamento = { principal: baixa.alocacao.principal, saldoAntes, data: baixa.data };
  return parcela.encargos.calcular(parcela, pagamento);
}

/** A baixa pronta para gravar, com o aviso de cadastro alterado (D79). */
export interface BaixaAGravar extends BaixaConferida {
  readonly cadastroAlterado: boolean;
}

/** `depois` da auditoria da baixa: encargo diferente do sugerido é ajuste e fica aqui (D70 c). */
export function retratoDaBaixa(conferida: BaixaAGravar): Record<string, DadoAuditado> {
  const { pedido, titulo, parcela, baixa, cadastroAlterado } = conferida;
  const { contaId, descricao } = pedido.entrada;
  return {
    tituloId: titulo.id,
    parcelaId: parcela.id,
    contaId,
    dataEfetiva: baixa.data.paraTexto(),
    aprovadoEm: titulo.aprovadoEm?.toISOString() ?? null,
    cadastroAlterado,
    valorPago: baixa.valorPago.paraDecimal(),
    principal: baixa.alocacao.principal.paraDecimal(),
    encargosSugeridos: emTexto(sugeridosPara(conferida)),
    encargosInformados: emTexto(baixa.alocacao),
    ...(descricao === undefined ? {} : { descricao }),
  };
}
