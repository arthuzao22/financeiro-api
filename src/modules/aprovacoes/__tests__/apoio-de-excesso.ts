import { sessaoDe } from '../../../infra/db/__tests__/cena-de-aprovacao.js';
import {
  inserirExcesso,
  inserirRegra,
  mudarSolicitacao,
  type NivelDoRetrato,
  type RegraDoCenario,
  ultimaSolicitacao,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { comoApp } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { lancarOk } from '../../titulos/__tests__/apoio-de-alcada.js';
import {
  type Cena,
  manual,
  parcela,
  parcelaEm,
  percentual,
} from '../../titulos/__tests__/apoio-de-edicao.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import { aprovar, type Mesa, ok, pendente, type Pessoa, tituloAgora } from './apoio-de-decisoes.js';

/**
 * Apoio do pedido de excesso de multa e juros (S6.4d1; D71 a D75). O título nasce, é editado e é aprovado
 * pela rota; só o pedido entra por SQL, como zflow_app e na sessão de quem pede, para escolher a regra e quem
 * pediu.
 */

export interface Encargos {
  readonly previsto: string;
  readonly limite: string;
  readonly teto: string;
}

export interface PedidoDeExcesso {
  readonly regra: RegraDoCenario;
  /** Quem pediu, na ordem: cada pedido substitui o anterior, e todos ficam impedidos (D74 d). Quem repete vira o último. */
  readonly por: readonly Pick<Pessoa, 'usuarioId'>[];
  /** Índice da parcela (padrão: a primeira). */
  readonly parcela?: number;
  readonly encargos?: Encargos;
}

/** Grava os pedidos e devolve o id do último, o pendente. */
export async function pedirExcesso(cena: Cena, t: Titulo, pedido: PedidoDeExcesso): Promise<string> {
  const organizacaoId = cena.ref.empresa;
  const quem = pedido.por.map((pessoa) => pessoa.usuarioId);
  const base = { organizacaoId, tituloId: t.id, parcelaId: parcelaEm(t, pedido.parcela ?? 0).id };
  let numero = (await ultimaSolicitacao(t.id))?.numero ?? 0;
  let id = '';
  for (const [i, usuarioId] of quem.entries()) {
    const anterior = id;
    const solicitantes = [...quem.slice(0, i).filter((id) => id !== usuarioId), usuarioId];
    numero += 1;
    const novo = { ...base, ...pedido.encargos, regra: pedido.regra, numero, solicitantes };
    id = await comoApp(sessaoDe({ organizacaoId }, usuarioId), async (x) => {
      if (anterior !== '') await mudarSolicitacao(anterior, `status = 'substituida'`, x);
      return inserirExcesso(novo, x);
    });
  }
  return id;
}

/** Regra que nenhum título da cena alcança: só o excesso a usa. */
export async function regraDoExcesso(
  cena: Cena,
  ...niveis: readonly NivelDoRetrato[]
): Promise<RegraDoCenario> {
  return inserirRegra({ organizacaoId: cena.ref.empresa, nome: 'Regra do excesso', niveis });
}

/** Um valor por título: dois iguais no mesmo dia são recusados como possível duplicidade (RN-07b). */
let centavos = 0;
export function valorNovo(reais: number): string {
  centavos += 1;
  return (reais + centavos / 100).toFixed(2);
}

/** Título de Caio abaixo da alçada: aberto, sem nenhuma solicitação. */
export async function nuncaAprovado(m: Cena): Promise<Titulo> {
  return lancarOk(m, valorNovo(4000));
}

/** Título de Caio aprovado por Davi: aberto, com `aprovado_em`. */
export async function jaAprovado(m: Mesa): Promise<Titulo> {
  const { t, id } = await pendente(m, valorNovo(9000));
  await ok(aprovar(m, id, m.davi));
  return tituloAgora(m, t.id);
}

/** Título aberto de duas parcelas: `primeira` em 10/03/2027 e `segunda` em 10/04/2027. */
export async function deDuasParcelas(m: Cena, primeira: string, segunda: string): Promise<Titulo> {
  return lancarOk(m, primeira, {
    parcelamento: manual(parcela(primeira, '2027-03-10'), parcela(segunda, '2027-04-10')),
    rateio: percentual([m.ref.categorias[0], '100']),
  });
}

export const SEM_EXCESSO: Titulo['parcelas'][number]['excesso'] = { tetoAprovado: null, pendente: null };

/** O mesmo título, só com o `excesso` da primeira parcela diferente: nada mais muda com o pedido. */
export function mudandoSoOExcesso(t: Titulo, excesso: Partial<typeof SEM_EXCESSO>): Titulo {
  const primeira = parcelaEm(t, 0);
  const parcelas = t.parcelas.map((p) =>
    p.id === primeira.id ? { ...p, excesso: { ...SEM_EXCESSO, ...excesso } } : p,
  );
  return { ...t, parcelas };
}
