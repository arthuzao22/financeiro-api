import type { Tx } from '../../../infra/db/banco.js';
import type { TituloSobBaixaService } from '../../titulos/services/titulo-sob-baixa.service.js';
import type {
  BaixaMultiplaDto,
  BaixaMultiplaMapper,
  TitulosBaixados,
} from '../mappers/baixa-multipla.mapper.js';
import type { BaixasEmCurso, BaixasGravadas, FachadaDaBaixa } from './fachada-da-baixa.js';
import { parcelasDoPedido } from './pedido-de-baixas.js';
import type { RecusasJuntas } from './recusas-juntas.js';

export interface DependenciasDeVariasParcelas {
  readonly titulos: Pick<TituloSobBaixaService, 'lerVarios'>;
  readonly recusas: RecusasJuntas;
  readonly mapper: BaixaMultiplaMapper;
}

/** O `operationId` de `POST /baixas`. */
export const OPERACAO_DE_VARIAS_PARCELAS = 'baixas.registrarMultipla';
/** Cinquenta títulos não cabem nos 5 s do padrão (D82 d). */
const DURACAO_MAXIMA_MS = 15_000;

/** `POST /baixas` (S6.6c, D82): as recusas saem juntas, e a resposta só traz o que mudou nos títulos. */
export class FachadaDeVariasParcelas implements FachadaDaBaixa<TitulosBaixados, BaixaMultiplaDto> {
  readonly operacao = OPERACAO_DE_VARIAS_PARCELAS;
  readonly transacao = { timeoutMs: DURACAO_MAXIMA_MS };
  readonly recusas: RecusasJuntas;

  constructor(private readonly deps: DependenciasDeVariasParcelas) {
    this.recusas = deps.recusas;
  }

  /** Fixa (D82 i): sem o nome da pessoa, que pode mudar antes da repetição. */
  descricaoPadrao({ pedido }: BaixasEmCurso): string {
    const quantas = parcelasDoPedido(pedido).length;
    return `Baixa múltipla (${String(quantas)} ${quantas === 1 ? 'parcela' : 'parcelas'})`;
  }

  /** Uma leitura para todos os títulos. */
  async reler(tx: Tx, { pedido }: BaixasEmCurso): Promise<TitulosBaixados> {
    const { ator, titulos } = pedido;
    const ids = titulos.map(({ tituloId }) => tituloId);
    const lidos = await this.deps.titulos.lerVarios(tx, { organizacaoId: ator.organizacaoId, ids });
    const naOrdemDoCorpo = ids.flatMap((id) => lidos.filter((titulo) => titulo.id === id));
    if (naOrdemDoCorpo.length !== ids.length) throw new Error('Título baixado não veio na releitura.');
    const donos = titulos.flatMap(({ tituloId, parcelas }) =>
      parcelas.map(({ parcelaId }) => [parcelaId, tituloId] as const),
    );
    return { titulos: naOrdemDoCorpo, tituloDaParcela: new Map(donos) };
  }

  paraDto(gravadas: BaixasGravadas, relido: TitulosBaixados): BaixaMultiplaDto {
    return this.deps.mapper.paraDto(gravadas, relido);
  }
}
