import { ErroConflito } from '../../../shared/errors/index.js';
import type {
  ClassificacaoGravada,
  MovimentacaoGravada,
  ParGravado,
} from '../../movimentacoes/services/livro-das-avulsas.service.js';
import type { EntradaLancarAvulsa } from '../validators/lancar-avulsa.validator.js';
import type { EntradaTransferir } from '../validators/transferir.validator.js';

type EmComum = Pick<EntradaTransferir, 'valor' | 'dataEfetiva' | 'descricao'>;

const mesmaLinha = (gravada: MovimentacaoGravada, { valor, dataEfetiva, descricao }: EmComum): boolean =>
  gravada.valor.igual(valor) && gravada.dataEfetiva.igual(dataEfetiva) && gravada.descricao === descricao;

/** Mesmo pedido, ainda valendo; senão 409 `idempotencia_conflito` ou `movimentacao_estornada` (D84 j). */
function exigirQueValha(mesmo: boolean, { id: movimentacaoId, estornoId }: MovimentacaoGravada): void {
  if (!mesmo) throw new ErroConflito('idempotencia_conflito');
  if (estornoId !== null) throw new ErroConflito('movimentacao_estornada', { movimentacaoId });
}

/** A transferência que a chave gravou é a deste pedido. */
export function exigirMesmaTransferencia([saida, entrada]: ParGravado, pedida: EntradaTransferir): void {
  const mesmasContas = saida.contaId === pedida.contaOrigemId && entrada.contaId === pedida.contaDestinoId;
  exigirQueValha(mesmasContas && mesmaLinha(saida, pedida), saida);
}

/** Na tarifa e no rendimento, o tipo já diz o sentido. */
const mesmoTipo = ({ tipo, sentido }: MovimentacaoGravada, pedida: EntradaLancarAvulsa): boolean =>
  tipo === pedida.tipo && (pedida.tipo !== 'ajuste_saldo' || sentido === pedida.sentido);

function mesmaClassificacao(
  [gravada, ...outras]: readonly ClassificacaoGravada[],
  { categoriaId, centroDeCustoId }: EntradaLancarAvulsa,
): boolean {
  if (gravada === undefined || outras.length > 0) throw new Error('Avulsa sem a classificação única.');
  return gravada.categoriaId === categoriaId && gravada.centroDeCustoId === centroDeCustoId;
}

/** A avulsa que a chave gravou é a deste pedido. A justificativa fica de fora: o livro não a guarda. */
export function exigirMesmaAvulsa(
  gravada: MovimentacaoGravada,
  classificacoes: readonly ClassificacaoGravada[],
  pedida: EntradaLancarAvulsa,
): void {
  const mesma =
    mesmoTipo(gravada, pedida) &&
    gravada.contaId === pedida.contaId &&
    mesmaLinha(gravada, pedida) &&
    mesmaClassificacao(classificacoes, pedida);
  exigirQueValha(mesma, gravada);
}
