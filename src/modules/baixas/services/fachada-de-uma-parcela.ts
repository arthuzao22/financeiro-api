import type { Tx } from '../../../infra/db/banco.js';
import type { TituloDto } from '../../titulos/mappers/titulo.mapper.js';
import type { TituloSobBaixaService } from '../../titulos/services/titulo-sob-baixa.service.js';
import type { BaixaMapper, BaixaRegistradaDto } from '../mappers/baixa.mapper.js';
import type { BaixasEmCurso, BaixasGravadas, FachadaDaBaixa } from './fachada-da-baixa.js';
import type { RecusaUnica } from './recusa-unica.js';

export interface DependenciasDeUmaParcela {
  readonly titulos: Pick<TituloSobBaixaService, 'reler'>;
  readonly recusas: RecusaUnica;
  readonly mapper: BaixaMapper;
}

/** O `operationId` de `POST /titulos/:id/baixas`. */
export const OPERACAO_DE_UMA_PARCELA = 'baixas.registrar';

/** O único item de uma lista: outra quantidade é defeito nosso. */
function unico<T>(itens: Iterable<T>): T {
  const [item, ...outros] = itens;
  if (item === undefined || outros.length > 0) throw new Error('A baixa simples tem um item só.');
  return item;
}

/** `POST /titulos/:id/baixas` (S6.4b, S6.5): a descrição é a do título, e a resposta o traz completo. */
export class FachadaDeUmaParcela implements FachadaDaBaixa<TituloDto, BaixaRegistradaDto> {
  readonly operacao = OPERACAO_DE_UMA_PARCELA;
  readonly transacao = {};
  readonly recusas: RecusaUnica;

  constructor(private readonly deps: DependenciasDeUmaParcela) {
    this.recusas = deps.recusas;
  }

  descricaoPadrao({ travados }: BaixasEmCurso): string {
    return unico(travados.values()).descricao;
  }

  async reler(tx: Tx, { pedido: { ator }, travados, hoje }: BaixasEmCurso): Promise<TituloDto> {
    return this.deps.titulos.reler(tx, { id: unico(travados.values()).id, ator, hoje });
  }

  paraDto({ movimentacao, cadastrosAlterados }: BaixasGravadas, titulo: TituloDto): BaixaRegistradaDto {
    const { id, contaId, dataEfetiva, valor: valorPago } = movimentacao;
    const alocacao = unico(movimentacao.alocacoes);
    const { parcelaId } = alocacao;
    const cadastroAlterado = cadastrosAlterados.has(titulo.id);
    const baixa = { id, parcelaId, contaId, dataEfetiva, valorPago, alocacao };
    return this.deps.mapper.paraDto(baixa, titulo, cadastroAlterado);
  }
}
