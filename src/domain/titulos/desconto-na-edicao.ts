import type { Dinheiro } from '../valores/dinheiro.js';
import type { ParcelaEmEdicao, PlanoDeEdicao, TituloEmEdicao } from './edicao-do-titulo.js';
import type { RegraDeEncargos } from './regra-de-encargos.js';
import type { TipoDoTitulo } from './titulo.maquina.js';

export interface TituloComDesconto extends Pick<TituloEmEdicao, 'parcelas'> {
  readonly tipo: TipoDoTitulo;
}

type Desconto = Pick<RegraDeEncargos, 'desconto' | 'descontoAte'>;

const passaDe = (desconto: Dinheiro, gravado: Desconto | undefined): boolean =>
  gravado === undefined || desconto.maiorQue(gravado.desconto);

/** Em algum dia o devedor passa a poder pagar menos. Parcela sem `gravado` = nova. */
function aumentou({ desconto, descontoAte }: Desconto, gravado: Desconto | undefined): boolean {
  if (desconto.ehZero()) return false;
  if (passaDe(desconto, gravado)) return true;
  const ateAntes = gravado?.descontoAte ?? null;
  return descontoAte !== null && ateAntes !== null && descontoAte.maiorQue(ateAntes);
}

/**
 * A edição cria ou aumenta o desconto de alguma parcela a receber (D94): valor maior, desconto que ela não
 * tinha, como na parcela nova, ou prazo mais longo. Diminuir, tirar e encurtar não contam, nem título a
 * pagar. O desconto do plano vale para todas as finais, mas só chega às novas e às que mudam.
 */
export function descontoCriadoOuAumentado(atual: TituloComDesconto, plano: PlanoDeEdicao): boolean {
  if (atual.tipo !== 'receber') return false;
  const gravadas = new Map<string, ParcelaEmEdicao>(atual.parcelas.map((parcela) => [parcela.id, parcela]));
  const alteradas = plano.mantidas.filter(({ mudou }) => mudou).map(({ id }) => gravadas.get(id));
  return [...alteradas, ...plano.novas.map(() => undefined)].some((gravada) =>
    aumentou(plano.encargos, gravada),
  );
}
