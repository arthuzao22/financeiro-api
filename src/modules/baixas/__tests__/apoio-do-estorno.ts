// Apoio de POST /movimentacoes/:id/estornar pela rota (S6.7c). Dinheiro em centavos.
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { EstornoSchema } from '../openapi/estorno.respostas.js';
import { semGravar } from './apoio-do-comprovante.js';
import { postarEm } from './apoio-do-teto.js';
import type { CenaDePagamento, OpcoesDoPedido, RecusaDaBaixa } from './cenario-da-rota-de-baixas.js';

export const JUSTIFICATIVA = 'Pago na conta errada';
/** Depois de todas as baixas dos cenários. */
export const DIA_DO_ESTORNO = '2026-12-21';

export interface AlvoDoEstorno {
  /** O id da movimentação. */
  readonly id: string;
  readonly corpo?: object;
}

/** Sem o que vier em `corpo`: em 21/12/2026, com justificativa. Sem sessão ou chave, a da cena e uma nova. */
export async function pedirEstorno(
  cena: CenaDePagamento,
  { id, corpo = {} }: AlvoDoEstorno,
  { sessao = cena.sessao, chave = novaChave('estorno') }: OpcoesDoPedido = {},
): Promise<Response> {
  return postarEm(cena, sessao, {
    caminho: `/movimentacoes/${id}/estornar`,
    corpo: { dataEfetiva: DIA_DO_ESTORNO, justificativa: JUSTIFICATIVA, ...corpo },
    chave,
  });
}

export type Estornada = z.infer<typeof EstornoSchema>;

/** O corpo do 201, sem campo a mais. */
export function estornadaDe(resposta: Response): Estornada {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return z.object({ dados: EstornoSchema }).strict().parse(resposta.body).dados;
}

export const estornarOk = async (cena: CenaDePagamento, id: string, corpo: object = {}): Promise<Estornada> =>
  estornadaDe(await pedirEstorno(cena, { id, corpo }));

/** O erro, com a prova de que nada mudou na empresa. */
export const estornoRecusado = async (
  cena: CenaDePagamento,
  alvo: AlvoDoEstorno,
  opcoes: OpcoesDoPedido = {},
): Promise<RecusaDaBaixa> => semGravar(cena, async () => pedirEstorno(cena, alvo, opcoes));

/** O saldo da conta em centavos. */
export const centavosEm = async (contaId: string): Promise<bigint> =>
  BigInt((await saldoDe(contaId)).replace('.', ''));

export interface NoBanco {
  readonly status: string;
  readonly versao: number;
  readonly aprovadoEm: Date | null;
  /** `status baixado`, com o baixado em centavos, por número. */
  readonly parcelas: readonly string[];
}

/** O título e as parcelas como estão gravados. */
export async function noBanco(tituloId: string): Promise<NoBanco> {
  const { rows } = await dono.query<NoBanco>(
    `select t.status, t.versao, t.aprovado_em as "aprovadoEm",
            (select array_agg(p.status || ' ' || (p.valor_baixado * 100)::bigint order by p.numero)
               from parcelas p where p.titulo_id = t.id) as parcelas
       from titulos t where t.id = $1`,
    [tituloId],
  );
  const [titulo] = rows;
  if (titulo === undefined) throw new Error('título do cenário não existe');
  return titulo;
}

/**
 * O que não fecha na empresa, refeito das linhas, sem confiar nos gatilhos: o saldo da conta é o inicial mais o
 * livro, o baixado é o principal das baixas não estornadas, e parcela e título têm o estado que ele pede.
 */
export async function incoerenciasNa(empresa: string): Promise<unknown[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `with vivas as (
       select a.parcela_id, sum(a.principal) as principal from movimentacao_alocacoes a
        where a.organizacao_id = $1
          and not exists (select 1 from movimentacoes e where e.estorno_de_id = a.movimentacao_id)
        group by a.parcela_id),
     devidas as (
       select p.*, coalesce(v.principal, 0) as pago from parcelas p left join vivas v on v.parcela_id = p.id
        where p.organizacao_id = $1)
     select 'saldo da conta' as erro, c.id from contas_financeiras c
      where c.organizacao_id = $1 and c.saldo_atual <> c.saldo_inicial + coalesce(
        (select sum(case m.sentido when 'entrada' then m.valor else -m.valor end) from movimentacoes m
          where m.conta_id = c.id), 0)
     union all select 'baixado da parcela', id from devidas where valor_baixado <> pago
     union all select 'estado da parcela', id from devidas
      where status <> case when status = 'cancelada' and pago = 0 then 'cancelada' when pago = 0 then 'aberta'
                           when pago = valor then 'liquidada' else 'parcial' end
     union all select 'estado do título', t.id from titulos t
      where t.organizacao_id = $1 and t.status in ('aberto', 'liquidado')
        and (t.status = 'liquidado') <> (select bool_and(d.pago = d.valor) from devidas d
                                          where d.titulo_id = t.id and d.status <> 'cancelada')
     union all select 'estorno torto', e.id from movimentacoes e join movimentacoes m on m.id = e.estorno_de_id
      where e.organizacao_id = $1
        and (e.valor <> m.valor or e.conta_id <> m.conta_id or e.sentido = m.sentido)`,
    [empresa],
  );
  return rows;
}
