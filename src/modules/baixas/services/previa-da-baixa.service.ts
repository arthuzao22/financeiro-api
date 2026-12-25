import { baixaSugerida } from '../../../domain/baixas/baixa-sugerida.js';
import { saldoDaParcela } from '../../../domain/baixas/saldo-da-parcela.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type {
  ParcelaParaBaixa,
  TituloParaBaixa,
  TituloSobBaixaService,
} from '../../titulos/services/titulo-sob-baixa.service.js';
import type { PreviaDaBaixaDto, PreviaDaBaixaMapper } from '../mappers/previa-da-baixa.mapper.js';
import type { EntradaPreviaDaBaixa } from '../validators/previa-da-baixa.validator.js';
import type { LeitorDoFuso } from './registro-de-baixa.service.js';
import { exigirTituloQueAceitaBaixa, parcelaDevida } from './titulo-que-aceita-baixa.js';

export interface DependenciasDaPrevia {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly titulos: Pick<TituloSobBaixaService, 'ler' | 'lerParcelas' | 'cadastroAlterado'>;
  readonly fuso: LeitorDoFuso;
  readonly mapper: PreviaDaBaixaMapper;
  readonly agora: () => Date;
}

export interface PedidoDePrevia {
  readonly ator: Ator;
  readonly tituloId: string;
  readonly entrada: EntradaPreviaDaBaixa;
}

interface TituloLido {
  readonly titulo: TituloParaBaixa;
  readonly parcela: ParcelaParaBaixa;
}

/**
 * O que a baixa de uma parcela custaria (`GET /titulos/:id/baixas/previa`, S6.5b; RN-13, D80 b, i), ao pagar
 * e ao receber. Só lê: sem trava, sem auditoria, nada fica reservado. O que ela confere é recusado como na
 * baixa e na mesma ordem; versão, conta, comprovante e limite de multa e juros ficam para a baixa.
 */
export class PreviaDaBaixaService {
  constructor(private readonly deps: DependenciasDaPrevia) {}

  async calcular(pedido: PedidoDePrevia): Promise<PreviaDaBaixaDto> {
    const { ator, entrada } = pedido;
    const { banco, fuso, agora, titulos, mapper } = this.deps;
    const { organizacaoId } = ator;
    return banco.comTenant(ator.noBanco(), async (tx) => {
      const hoje = DataDeNegocio.hoje(agora(), await fuso.ler(tx, organizacaoId));
      const { titulo, parcela } = await this.ler(tx, pedido);
      const saldo = saldoDaParcela(parcela);
      const { principal = saldo, dataEfetiva: data = hoje } = entrada;
      const baixa = baixaSugerida(parcela, { principal, data }, hoje);
      const cadastroAlterado = await titulos.cadastroAlterado(tx, organizacaoId, titulo);
      return mapper.paraDto({ versao: titulo.versao, parcelaId: parcela.id, saldo, baixa, cadastroAlterado });
    });
  }

  /**
   * O título, com a `versao`, ANTES das parcelas: cada comando vê o que já foi confirmado, então uma baixa
   * entre os dois deixa a versão velha, e baixar com ela é 409. Na ordem inversa, passaria com o saldo antigo.
   */
  private async ler(tx: Tx, { ator, tituloId, entrada }: PedidoDePrevia): Promise<TituloLido> {
    const chave = { organizacaoId: ator.organizacaoId, id: tituloId };
    const titulo = await this.deps.titulos.ler(tx, chave);
    exigirTituloQueAceitaBaixa(titulo, ator);
    const parcelas = await this.deps.titulos.lerParcelas(tx, chave);
    return { titulo, parcela: parcelaDevida(parcelas, entrada.parcelaId) };
  }
}
