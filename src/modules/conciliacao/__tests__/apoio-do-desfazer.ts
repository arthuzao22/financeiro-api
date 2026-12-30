// Apoio de quem prova POST /conciliacao/:id/desfazer (S7.8b): o par conciliado sem gastar o limite de escritas
// e o que tem de bater no fim. Dinheiro em centavos, com sinal.
import { expect } from 'vitest';
import type { ParSugerido } from '../../../domain/conciliacao/pares-da-sugestao.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { centavosEm, incoerenciasNa } from '../../baixas/__tests__/apoio-do-estorno.js';
import { type Cena, conciliarPar } from './apoio-das-sugestoes.js';
import { paresDiretos } from './apoio-do-aceite.js';

/** Nas duas contas da cena. */
export const SALDO = 10_000_000n;

export interface ParConciliado extends ParSugerido {
  readonly id: string;
}

export async function parLivre(cena: Cena, centavos: bigint): Promise<ParSugerido> {
  const [par] = await paresDiretos(cena, centavos);
  if (par === undefined) throw new Error('faltou par');
  return par;
}

/** Uma linha e uma tarifa (ou rendimento) lançada à mão, conciliadas por SQL. */
export async function parConciliado(cena: Cena, centavos: bigint): Promise<ParConciliado> {
  const par = await parLivre(cena, centavos);
  return { ...par, id: await conciliarPar(cena, par.linhaId, par.movimentacaoId) };
}

/** As conciliações que publicaram a mudança no outbox, uma por evento. */
export async function eventosNa(empresa: string): Promise<string[]> {
  const { rows } = await dono.query<{ id: string; payload: unknown }>(
    `select agregado_id as id, payload from eventos_outbox
      where organizacao_id = $1 and tipo = 'conciliacao.status_alterado' order by id`,
    [empresa],
  );
  for (const { payload } of rows) {
    expect(payload).toEqual({ acao: 'desfazer', de: 'ativa', para: 'desfeita' });
  }
  return rows.map(({ id }) => id).sort();
}

async function auditadasNa(empresa: string): Promise<string[]> {
  const { rows } = await dono.query<{ id: string }>(
    `select entidade_id as id from auditoria_logs
      where organizacao_id = $1 and acao = 'conciliacao.desfazer'`,
    [empresa],
  );
  return rows.map(({ id }) => id).sort();
}

/** Refeito dos itens: solta com item ativo, ativa com item solto, item em duas ativas, lados que não somam igual. */
async function conciliacoesTortasNa(empresa: string): Promise<unknown[]> {
  const { rows } = await dono.query<object>(
    `with i as (select i.*, c.status from conciliacao_itens i join conciliacoes c on c.id = i.conciliacao_id
                 where i.organizacao_id = $1)
     select 'situação do item' as erro, id::text from i where ativo <> (status = 'ativa')
     union all select 'em duas ativas', coalesce(extrato_linha_id, movimentacao_id)::text from i where ativo
      group by coalesce(extrato_linha_id, movimentacao_id) having count(*) > 1
     union all select 'ativa com linha anulada', i.id::text from i join extrato_linhas e on e.id = i.extrato_linha_id
      where i.ativo and e.anulada_em is not null
     union all select 'lados diferentes', i.conciliacao_id::text from i
       left join extrato_linhas e on e.id = i.extrato_linha_id
       left join movimentacoes m on m.id = i.movimentacao_id
      group by i.conciliacao_id
     having sum(coalesce(e.valor, 0))
         <> sum(coalesce(case m.sentido when 'entrada' then m.valor else -m.valor end, 0))`,
    [empresa],
  );
  return rows;
}

/** Ninguém ficou com a conta, nem com transação aberta: o `nowait` falharia. */
async function contasLivres(empresa: string): Promise<void> {
  await dono.query('select 1 from contas_financeiras where organizacao_id = $1 for update nowait', [empresa]);
}

export interface Fechamento {
  /** Da conta da cena. */
  readonly saldo: bigint;
  readonly ativas: number;
  /** As desfeitas pela rota: cada uma com uma auditoria e um evento, e mais nenhum. */
  readonly desfeitas: readonly string[];
}

export async function fecha(cena: Cena, { saldo, ativas, desfeitas }: Fechamento): Promise<void> {
  const { empresa, contaId } = cena;
  const { rows } = await dono.query<{ id: string; status: string }>(
    'select id, status from conciliacoes where organizacao_id = $1 order by id',
    [empresa],
  );
  const esperadas = [...desfeitas].sort();
  expect(rows.filter(({ status }) => status === 'desfeita').map(({ id }) => id)).toEqual(esperadas);
  expect(rows.filter(({ status }) => status === 'ativa')).toHaveLength(ativas);
  expect(await auditadasNa(empresa)).toEqual(esperadas);
  expect(await eventosNa(empresa)).toEqual(esperadas);
  expect(await conciliacoesTortasNa(empresa)).toEqual([]);
  expect(await centavosEm(contaId)).toBe(saldo);
  expect(await incoerenciasNa(empresa)).toEqual([]);
  await contasLivres(empresa);
}
