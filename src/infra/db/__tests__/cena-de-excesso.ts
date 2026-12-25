// Cena do pedido de excesso de multa e juros (S6.4c2, migrations 08d a 08d-3; D71 a D75): título aberto de
// R$ 100,00 com uma regra de um nível em que qualquer uma das pessoas decide, inclusive o criador (para
// provar que a segregação o barra). Cada passo é uma transação de zflow_app, na sessão de quem age.
import { expect } from 'vitest';
import {
  type Cena,
  EM_APROVACAO,
  APROVADO,
  editadoPor,
  mudarTitulo,
  na,
  pessoasDaAprovacao,
  sessaoDe,
} from './cena-de-aprovacao.js';
import {
  decidir,
  inserirExcesso,
  inserirSolicitacao,
  mudarSolicitacao,
  type NovoExcesso,
  porPessoas,
} from './cenario-de-aprovacoes.js';
import { comoApp, comoDonoEmTransacao, dono, type Executor } from './cenario-de-cadastros.js';
import { completoDa, type ParcelaDoTitulo } from './cenario-de-titulos.js';

export type SemPedido = Omit<Cena, 'solicitacaoId'> & {
  readonly parcelaId: string;
  /** Só com duas parcelas; senão, vazio. */
  readonly outraParcelaId: string;
};
export type ComExcesso = SemPedido & { readonly solicitacaoId: string };

export const DUAS_DE_50: readonly ParcelaDoTitulo[] = [{ valor: '50.00' }, { valor: '50.00' }];

/** Título aberto, nunca aprovado e sem solicitação; padrão, uma parcela de R$ 100,00. */
export async function semPedido(parcelas?: readonly ParcelaDoTitulo[]): Promise<SemPedido> {
  const pessoas = await pessoasDaAprovacao((g) => [porPessoas(1, 1, [g.ana, g.bia, g.davi, g.usuarioId])]);
  const gravado = await completoDa(pessoas, parcelas === undefined ? {} : { parcelas });
  const [parcelaId = '', outraParcelaId = ''] = gravado.parcelas;
  return { ...pessoas, tituloId: gravado.id, parcelaId, outraParcelaId };
}

/** `quem` pede o excesso; padrão, a primeira solicitação do título e só ele na lista. */
export async function pedir(c: SemPedido, quem: string, dados: Partial<NovoExcesso> = {}): Promise<string> {
  return comoApp(sessaoDe(c, quem), async (x) => inserirExcesso({ ...c, solicitantes: [quem], ...dados }, x));
}

/** `quem` substitui o pedido `anterior` por outro, no mesmo COMMIT. */
export async function refazer(
  c: SemPedido,
  anterior: string,
  dados: Pick<NovoExcesso, 'solicitantes' | 'numero'> & { readonly quem: string },
): Promise<string> {
  return comoApp(sessaoDe(c, dados.quem), async (x) => {
    await mudarSolicitacao(anterior, `status = 'substituida'`, x);
    return inserirExcesso({ ...c, ...dados }, x);
  });
}

/** Davi pede o excesso da parcela: a primeira solicitação do título. */
export async function comExcesso(parcelas?: readonly ParcelaDoTitulo[]): Promise<ComExcesso> {
  const c = await semPedido(parcelas);
  return { ...c, solicitacaoId: await pedir(c, c.davi) };
}

type Pedido = Pick<Cena, 'organizacaoId' | 'solicitacaoId'>;

/** A pessoa aprova o nível único e a solicitação encerra, na transação de quem chama. */
export async function aprovarNaConexao(c: Pedido, usuarioId: string, x: Executor): Promise<void> {
  await decidir({ ...c, usuarioId }, x);
  await mudarSolicitacao(c.solicitacaoId, `status = 'aprovada'`, x);
}

export async function aprovarPor(c: Pedido, usuarioId: string): Promise<void> {
  await na(c, usuarioId, async (x) => aprovarNaConexao(c, usuarioId, x));
}

export async function rejeitarPor(c: Pedido, usuarioId: string): Promise<void> {
  await na(c, usuarioId, async (x) => {
    await decidir({ ...c, usuarioId, decisao: 'rejeitar' }, x);
    await mudarSolicitacao(c.solicitacaoId, `status = 'rejeitada'`, x);
  });
}

export async function encerrarPor(
  c: Pedido,
  usuarioId: string,
  status: 'cancelada' | 'substituida',
): Promise<void> {
  await na(c, usuarioId, async (x) => mudarSolicitacao(c.solicitacaoId, `status = '${status}'`, x));
}

/** Nem aprova nem rejeita o pedido. */
export async function naoDecide(
  c: SemPedido,
  solicitacaoId: string,
  recusa: { readonly quem: string; readonly por: object },
): Promise<void> {
  for (const decisao of ['aprovar', 'rejeitar']) {
    const decidindo = na(c, recusa.quem, async (x) =>
      decidir({ ...c, solicitacaoId, usuarioId: recusa.quem, decisao }, x),
    );
    await expect(decidindo, decisao).rejects.toMatchObject(recusa.por);
  }
}

/** O título passa pela aprovação normal (solicitação 1, pela regra da cena), decidida por Ana. */
export async function comTituloAprovado(c: SemPedido): Promise<SemPedido> {
  const normal = await comoApp(sessaoDe(c, c.usuarioId), async (x) => {
    const id = await inserirSolicitacao({ ...c, motivo: 'alteracao' }, x);
    await mudarTitulo(c.tituloId, EM_APROVACAO, x);
    return id;
  });
  await na(c, c.ana, async (x) => {
    await aprovarNaConexao({ ...c, solicitacaoId: normal }, c.ana, x);
    await mudarTitulo(c.tituloId, APROVADO, x);
  });
  return c;
}

/** Edição sensível de `quem` no título aprovado que não cai em regra: segue aberto, sem `aprovado_em`. */
export const semAprovacaoPor = (quem: string): string => `aprovado_em = null, ${editadoPor(quem)}`;

/**
 * Põe no passado a data do fim, como dono e sem os gatilhos: nenhum caminho real chega a isso. Serve para
 * provar, sozinha, cada uma das outras condições que impedem quem pediu.
 */
export async function envelhecer(tabela: 'solicitacoes_aprovacao' | 'parcelas', id: string): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    await x.query(`set local session_replication_role = 'replica'`);
    await x.query(`update ${tabela} set updated_at = '2000-01-01' where id = $1`, [id]);
  });
}

/** Quando o teto caiu, em texto; `null` = vale. */
export async function quedaDoTeto(solicitacaoId: string): Promise<string | null | undefined> {
  const { rows } = await dono.query<{ queda: string | null }>(
    `select teto_derrubado_em::text as queda from solicitacoes_aprovacao where id = $1`,
    [solicitacaoId],
  );
  return rows[0]?.queda;
}

/** "número status" de cada solicitação do título, na ordem. */
export async function solicitacoesDo(tituloId: string): Promise<string[]> {
  const { rows } = await dono.query<{ resumo: string }>(
    `select numero || ' ' || status as resumo from solicitacoes_aprovacao where titulo_id = $1 order by numero`,
    [tituloId],
  );
  return rows.map(({ resumo }) => resumo);
}
