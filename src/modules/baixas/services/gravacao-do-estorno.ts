import type { Movimentacao } from '../../../domain/baixas/movimentacao.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { TAMANHO_MAXIMO_DESCRICAO } from '../../../shared/validators/schemas-comuns.js';
import type {
  LivroDaBaixaService,
  MovimentacaoGravada,
} from '../../movimentacoes/services/livro-da-baixa.service.js';
import type {
  TituloParaBaixa,
  TituloSobBaixaService,
} from '../../titulos/services/titulo-sob-baixa.service.js';
import type { EstornoGravado } from '../mappers/estorno.mapper.js';
import { type ParcelaAEstornar, retratoDoEstorno } from './retrato-do-estorno.js';

export interface DependenciasDaGravacaoDoEstorno {
  readonly livro: Pick<LivroDaBaixaService, 'lancarEstorno'>;
  readonly titulos: Pick<TituloSobBaixaService, 'desfazer'>;
  readonly auditor: Pick<Auditor, 'registrarLote'>;
}

/** Tudo conferido e com todas as travas: só falta gravar. */
export interface EstornoAGravar {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
  readonly chaveIdempotencia: string;
  readonly justificativa: string;
  readonly original: MovimentacaoGravada;
  /** De `Estorno.de`. */
  readonly inversa: Movimentacao;
  readonly titulos: readonly TituloParaBaixa[];
  readonly parcelas: readonly ParcelaAEstornar[];
}

const ACAO = 'baixa.estornar';
const ENTIDADE = 'baixa';
const PREFIXO = 'Estorno: ';

/** `Estorno: ` e a descrição da original, cortada por code points no limite do livro (D83 m). */
export function descricaoDoEstorno(original: string): string {
  return Array.from(`${PREFIXO}${original}`).slice(0, TAMANHO_MAXIMO_DESCRICAO).join('');
}

export interface InversaALancar extends Pick<
  EstornoAGravar,
  'ator' | 'original' | 'inversa' | 'chaveIdempotencia'
> {
  /** Só na transferência: novo, e o mesmo nas duas pernas. */
  readonly parId?: string | null;
}

/** A linha do estorno no livro, igual para a baixa e para a avulsa. A pessoa é a da original (D87). */
export async function lancarInversa(
  tx: Tx,
  livro: Pick<LivroDaBaixaService, 'lancarEstorno'>,
  { ator, original, inversa, chaveIdempotencia, parId = null }: InversaALancar,
): Promise<EstornoGravado> {
  const { contaId, sentido, valor, dataEfetiva } = inversa;
  const descricao = descricaoDoEstorno(original.descricao);
  const lancado = { contaId, sentido, valor, dataEfetiva, descricao, estornoDeId: original.id, parId };
  const id = await livro.lancarEstorno(tx, {
    ...lancado,
    organizacaoId: ator.organizacaoId,
    pessoaId: original.pessoaId,
    chaveIdempotencia,
    criadoPor: ator.noBanco().usuarioId,
  });
  return { id, ...lancado };
}

/** A escrita do estorno de uma baixa inteira (RN-04, RN-18). */
export class GravacaoDoEstorno {
  constructor(private readonly deps: DependenciasDaGravacaoDoEstorno) {}

  /** Livro → títulos → parcelas → auditoria: `valor_baixado` só cai depois do estorno no livro. */
  async gravar(tx: Tx, aGravar: EstornoAGravar): Promise<EstornoGravado> {
    const { ator, origem, titulos, parcelas } = aGravar;
    const estorno = await lancarInversa(tx, this.deps.livro, aGravar);
    await this.deps.titulos.desfazer(tx, { ator, origem, titulos, parcelas });
    await this.auditar(tx, aGravar, estorno);
    return estorno;
  }

  /** Um por parcela, todos na movimentação ORIGINAL (D83 l). */
  private async auditar(
    tx: Tx,
    { ator, origem, justificativa, original, parcelas }: EstornoAGravar,
    estorno: EstornoGravado,
  ): Promise<void> {
    const auditado = { estorno, justificativa, quantidadeDeParcelas: parcelas.length };
    const registros = parcelas.map((parcela) => ({
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: ACAO,
      entidadeTipo: ENTIDADE,
      entidadeId: original.id,
      depois: retratoDoEstorno(auditado, parcela),
      origem,
    }));
    await this.deps.auditor.registrarLote(tx, registros);
  }
}
