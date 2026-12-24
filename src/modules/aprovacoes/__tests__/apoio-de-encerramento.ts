import type { Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { quedaDoTeto } from '../../../infra/db/__tests__/cena-de-excesso.js';
import { type RegraDoCenario, ultimaSolicitacao } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { linhaBancaria } from '../../../domain/titulos/__tests__/montar-linha.js';
import { cancelar, MOTIVO as MOTIVO_DO_CANCELAMENTO } from '../../titulos/__tests__/apoio-de-cancelamento.js';
import { JUSTIFICATIVA } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import {
  type Cena,
  editar,
  gravadoDo,
  manual,
  parcela,
  percentual,
} from '../../titulos/__tests__/apoio-de-edicao.js';
import { lancarOk } from '../../titulos/__tests__/apoio-de-alcada.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import { aprovar, type Mesa, ok, type Pessoa, retratoDo, tituloAgora } from './apoio-de-decisoes.js';
import { pedirExcesso, valorNovo } from './apoio-de-excesso.js';

/**
 * Apoio de encerrar o pedido de excesso de multa e juros com o título (S6.4d2; D76 c): os títulos nascem,
 * são aprovados, editados e cancelados pela rota; só o pedido entra por SQL.
 */

export const DESCONTO_ATE = '2027-03-01';
export const ENCARGOS = { multa: '2', jurosAoMes: '1', desconto: '5.00', descontoAte: DESCONTO_ATE };

/** Boleto de `valor` com vencimento em 10/03/2027 (fator 1746). */
export const boletoDe = (valor: string, banco = '001'): string =>
  linhaBancaria({ banco, fator: '1746', valor: valor.replace('.', '').padStart(10, '0') });

/** Os campos a mais de um título de Caio com multa, juros e desconto. */
type Extras = (cena: Cena) => { readonly valor: string; readonly extra: object };

/** Duas parcelas acima de R$ 5.000,00 cada: o que sobrar da edição ainda cai na regra da mesa. */
export const deDuas: Extras = (cena) => {
  const [a, b] = [valorNovo(6000), valorNovo(7000)];
  const parcelamento = manual(parcela(a, '2027-03-10'), parcela(b, '2027-04-10'));
  const rateio = percentual([cena.ref.categorias[0], '100']);
  return { valor: a, extra: { parcelamento, rateio, encargos: ENCARGOS } };
};

/** Uma parcela com a linha digitável (só cabe em parcela única). */
export const comBoleto: Extras = () => {
  const valor = valorNovo(9000);
  return { valor, extra: { linhaDigitavel: boletoDe(valor), encargos: ENCARGOS } };
};

export async function ligarRegra(m: Mesa, ativo: boolean): Promise<void> {
  await dono.query('update regras_aprovacao set ativo = $2 where id = $1', [m.regra.id, ativo]);
}

/** Título aberto de Caio: aprovado por Davi, ou lançado com a regra da mesa desligada (nunca aprovado). */
export async function aberto(m: Mesa, extras: Extras, aprovado: boolean): Promise<Titulo> {
  await ligarRegra(m, aprovado);
  const { valor, extra } = extras(m);
  const t = await lancarOk(m, valor, extra);
  if (aprovado) await ok(aprovar(m, (await ultimaSolicitacao(t.id))?.id ?? '', m.davi));
  const depois = await tituloAgora(m, t.id);
  expect([depois.status, depois.aprovadoEm !== null]).toEqual(['aberto', aprovado]);
  return depois;
}

/** Um pedido de `por` em cada parcela, na ordem das parcelas. */
export async function excessosDe(
  cena: Cena,
  t: Titulo,
  { regra, por }: { readonly regra: RegraDoCenario; readonly por: Pick<Pessoa, 'usuarioId'> },
): Promise<string[]> {
  const ids: string[] = [];
  for (const indice of t.parcelas.keys()) {
    ids.push(await pedirExcesso(cena, t, { regra, por: [por], parcela: indice }));
  }
  return ids;
}

/** Edita na versão de `t`; a justificativa vai sempre (só o aprovado a exige). */
export async function editarPor(
  cena: Cena,
  { t, por }: { readonly t: Titulo; readonly por: Pessoa },
  corpo: object,
): Promise<Response> {
  const completo = { versao: t.versao, justificativa: JUSTIFICATIVA, ...corpo };
  return editar(cena.app, por.sessao, { id: t.id, corpo: completo });
}

/** Caio cancela na versão de `t`. */
export async function cancelarTitulo(cena: Cena, t: Titulo): Promise<Response> {
  const corpo = { versao: t.versao, justificativa: MOTIVO_DO_CANCELAMENTO };
  return cancelar(cena, { id: t.id, corpo });
}

const Historia = z.object({
  status: z.string(),
  versao: z.number(),
  auditorias: z.array(z.object({ acao: z.string(), por: z.string(), transacao: z.string() })),
  eventos: z.array(z.object({ tipo: z.string(), payload: z.unknown() })),
});
export type Historia = z.infer<typeof Historia>;

/** O pedido, com a auditoria e os eventos dele. Gravado por SQL, nasce sem nenhum dos dois. */
export async function historiaDo(id: string): Promise<Historia> {
  const { rows } = await dono.query(
    `select s.status, s.versao,
            coalesce((select jsonb_agg(jsonb_build_object('acao', a.acao, 'por', a.usuario_id,
                                                          'transacao', a.xmin::text) order by a.id)
                        from auditoria_logs a where a.entidade_id = s.id), '[]') as auditorias,
            coalesce((select jsonb_agg(jsonb_build_object('tipo', e.tipo, 'payload', e.payload) order by e.id)
                        from eventos_outbox e where e.agregado_id = s.id), '[]') as eventos
       from solicitacoes_aprovacao s where s.id = $1`,
    [id],
  );
  return Historia.parse(rows[0]);
}

/** A transação que gravou a última auditoria `acao` do título. */
async function transacaoDa(tituloId: string, acao: string): Promise<string | undefined> {
  const { rows } = await dono.query<{ transacao: string }>(
    `select xmin::text as transacao from auditoria_logs where entidade_id = $1 and acao = $2
      order by created_at desc, id desc limit 1`,
    [tituloId, acao],
  );
  return rows[0]?.transacao;
}

/**
 * Cada pedido virou `cancelada` com exatamente uma auditoria `aprovacao.cancelar` de `por` e um evento, na
 * mesma transação da auditoria `acao` do título.
 */
export async function conferirEncerrados(
  t: Pick<Titulo, 'id'>,
  ids: readonly string[],
  { por, acao }: { readonly por: Pessoa; readonly acao: 'titulo.editar' | 'titulo.cancelar' },
): Promise<void> {
  const transacao = await transacaoDa(t.id, acao);
  const payload = { acao: 'cancelar', de: 'pendente', para: 'cancelada' };
  for (const id of ids) {
    expect(await historiaDo(id)).toEqual({
      status: 'cancelada',
      versao: 2,
      auditorias: [{ acao: 'aprovacao.cancelar', por: por.usuarioId, transacao }],
      eventos: [{ tipo: 'aprovacao.status_alterado', payload }],
    });
  }
}

/** Os pedidos seguem pendentes, sem auditoria nem evento. */
export async function conferirMantidos(ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    expect(await historiaDo(id)).toEqual({ status: 'pendente', versao: 1, auditorias: [], eventos: [] });
  }
}

/** Título, pedidos, auditorias e eventos, para provar que uma recusa não gravou nada. */
export async function tudoDe(t: Pick<Titulo, 'id'>, ids: readonly string[]): Promise<unknown> {
  const historias: Historia[] = [];
  for (const id of ids) historias.push(await historiaDo(id));
  return [await gravadoDo(t.id), await retratoDo(t.id), historias];
}

export const tetoCaiu = async (id: string): Promise<boolean> => typeof (await quedaDoTeto(id)) === 'string';
