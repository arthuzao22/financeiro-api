import { baixaSugerida } from '../../../domain/baixas/baixa-sugerida.js';
import type { Baixa } from '../../../domain/baixas/baixa.js';
import { descontoSemJustificativa } from '../../../domain/baixas/desconto-ao-receber.js';
import { limiteNaPrevia, type LimiteNaPrevia } from '../../../domain/baixas/limite-de-encargos.js';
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
import type { LeitorDoFuso } from './leitor-do-fuso.js';
import type { LimiteDaBaixaService } from './limite-da-baixa.service.js';
import { exigirTituloQueAceitaBaixa, parcelaDevida } from './titulo-que-aceita-baixa.js';

export interface DependenciasDaPrevia {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly titulos: Pick<TituloSobBaixaService, 'ler' | 'lerParcelas' | 'cadastroAlterado'>;
  /** O da composição da prévia, que não trava o módulo nem as regras. */
  readonly limite: Pick<LimiteDaBaixaService, 'limiteDe'>;
  readonly fuso: LeitorDoFuso;
  readonly mapper: PreviaDaBaixaMapper;
  readonly agora: () => Date;
}

/**
 * Tudo lido do mesmo instante: com uma edição e uma baixa confirmadas no meio, as baixas lidas não caberiam
 * na parcela lida. Nenhuma leitura daqui pode travar linha.
 */
const NUM_RETRATO_SO = { retratoUnico: true } as const;

export interface PedidoDePrevia {
  readonly ator: Ator;
  readonly tituloId: string;
  readonly entrada: EntradaPreviaDaBaixa;
}

interface TituloLido {
  readonly titulo: TituloParaBaixa;
  readonly parcelas: readonly ParcelaParaBaixa[];
  readonly parcela: ParcelaParaBaixa;
}

/**
 * O que a baixa de uma parcela custaria (`GET /titulos/:id/baixas/previa`, S6.5b; RN-13, D80 b, i), ao pagar
 * e ao receber. Só lê, num retrato só: sem trava, sem auditoria, nada fica reservado. O que mudou depois do
 * retrato deixa a `versao` devolvida velha, e baixar com ela é 409. O que ela confere é recusado como na
 * baixa e na mesma ordem; versão, conta e comprovante ficam para a baixa. O limite de multa e juros (D69,
 * D75) só é informado: quem recusa é a baixa, com as regras e o teto da hora dela.
 */
export class PreviaDaBaixaService {
  constructor(private readonly deps: DependenciasDaPrevia) {}

  async calcular(pedido: PedidoDePrevia): Promise<PreviaDaBaixaDto> {
    const { ator, entrada } = pedido;
    const { banco, fuso, agora, titulos, mapper } = this.deps;
    const { organizacaoId } = ator;
    const calcular = async (tx: Tx): Promise<PreviaDaBaixaDto> => {
      const hoje = DataDeNegocio.hoje(agora(), await fuso.ler(tx, organizacaoId));
      const lido = await this.ler(tx, pedido);
      const { titulo, parcela } = lido;
      const saldo = saldoDaParcela(parcela);
      const { principal = saldo, dataEfetiva: data = hoje } = entrada;
      const baixa = baixaSugerida(parcela, { principal, data }, hoje);
      const limite = await this.limiteDa(tx, organizacaoId, { ...lido, baixa });
      const cadastroAlterado = await titulos.cadastroAlterado(tx, organizacaoId, titulo);
      const semJustificativa = descontoSemJustificativa({ tipo: titulo.tipo, parcela }, { principal, data });
      const daBaixa = { saldo, baixa, descontoSemJustificativa: semJustificativa };
      const { versao } = titulo;
      return mapper.paraDto({ versao, parcelaId: parcela.id, ...daBaixa, cadastroAlterado, limite });
    };
    return banco.comTenant(ator.noBanco(), calcular, NUM_RETRATO_SO);
  }

  /** O título antes das parcelas pela ordem das recusas: o retrato é o mesmo para os dois. */
  private async ler(tx: Tx, { ator, tituloId, entrada }: PedidoDePrevia): Promise<TituloLido> {
    const chave = { organizacaoId: ator.organizacaoId, id: tituloId };
    const titulo = await this.deps.titulos.ler(tx, chave);
    exigirTituloQueAceitaBaixa(titulo, ator);
    const parcelas = await this.deps.titulos.lerParcelas(tx, chave);
    return { titulo, parcelas, parcela: parcelaDevida(parcelas, entrada.parcelaId) };
  }

  /** O limite desta baixa, com os encargos sugeridos; `null` = nada a limita. */
  private async limiteDa(
    tx: Tx,
    organizacaoId: string,
    { titulo, parcelas, parcela, baixa }: TituloLido & { readonly baixa: Baixa },
  ): Promise<LimiteNaPrevia | null> {
    const alvo = { organizacaoId, titulo, parcelas, parcela };
    const { limite, anteriores } = await this.deps.limite.limiteDe(tx, alvo);
    return limiteNaPrevia(limite, anteriores, { ...baixa.alocacao, data: baixa.data });
  }
}
