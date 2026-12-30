// S7.9b (QA) · apoio de GET /extratos: a página, a lista inteira e o que o banco diz de cada linha, lido sem usar o
// SQL da rota (a situação sai do status da conciliação, não de `ativo`).
import { expect } from 'vitest';
import { z } from 'zod';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import type { SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { ler } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { LinhaDoExtratoSchema } from '../openapi/extratos.respostas.js';
import type { Cena } from './apoio-das-sugestoes.js';

export type LinhaLida = z.infer<typeof LinhaDoExtratoSchema>;
const Pagina = z
  .object({
    dados: z.array(LinhaDoExtratoSchema),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();
export type PaginaDoExtrato = z.infer<typeof Pagina>;

export type Leitor = Pick<Cena, 'app' | 'sessao' | 'contaId'>;

/** Da conta da cena, se `consulta` não disser outra. */
export const pedirExtrato = async (
  { contaId, ...quem }: Leitor,
  consulta: object = {},
  sessao: SessaoWeb = quem.sessao,
): ReturnType<typeof ler> => ler(quem, { caminho: '/extratos', consulta: { contaId, ...consulta }, sessao });

export async function paginaDoExtrato(
  cena: Leitor,
  consulta: object = {},
  sessao: SessaoWeb = cena.sessao,
): Promise<PaginaDoExtrato> {
  const resposta = await pedirExtrato(cena, consulta, sessao);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return Pagina.parse(resposta.body);
}

/** As páginas até a última, com este limite; nenhuma vem vazia, salvo a única. */
export async function paginasDoExtrato(
  cena: Leitor,
  limite: number,
  consulta: object = {},
): Promise<LinhaLida[][]> {
  const paginas: LinhaLida[][] = [];
  let cursor: string | null = null;
  do {
    const lida = await paginaDoExtrato(cena, { ...consulta, limite, ...(cursor !== null && { cursor }) });
    paginas.push(lida.dados);
    cursor = lida.meta.proximoCursor;
  } while (cursor !== null && paginas.length < 500);
  return paginas;
}

export const linhasDoExtrato = async (
  cena: Leitor,
  consulta: object = {},
  sessao: SessaoWeb = cena.sessao,
): Promise<LinhaLida[]> => (await paginaDoExtrato(cena, { limite: 200, ...consulta }, sessao)).dados;

export const idsDoExtrato = async (cena: Leitor, consulta: object = {}): Promise<string[]> =>
  (await linhasDoExtrato(cena, consulta)).map(({ id }) => id);

/** `[id, situação, conciliação, linhas dela, movimentações dela]`. */
export type Resumida = readonly [string, string, string | null, number, number];

export const resumida = ({ id, situacao, conciliacao }: LinhaLida): Resumida => [
  id,
  situacao,
  conciliacao?.id ?? null,
  conciliacao?.quantidadeDeLinhas ?? 0,
  conciliacao?.quantidadeDeMovimentacoes ?? 0,
];

interface NoBanco {
  readonly id: string;
  readonly situacao: string;
  readonly conciliacao: string | null;
  readonly linhas: number;
  readonly movs: number;
}

/** Todas as linhas da conta, inclusive as anuladas, da mais nova para a mais antiga. */
export async function extratoNoBanco(contaId: string): Promise<Resumida[]> {
  const { rows } = await dono.query<NoBanco>(
    `with c as (select c.id, array_agg(i.extrato_linha_id) as linha_ids, count(i.extrato_linha_id)::int as linhas,
                       count(i.movimentacao_id)::int as movs
                  from conciliacoes c join conciliacao_itens i on i.conciliacao_id = c.id
                 where c.conta_id = $1 and c.status = 'ativa' group by c.id)
     select e.id, c.id as conciliacao, coalesce(c.linhas, 0) as linhas, coalesce(c.movs, 0) as movs,
            case when e.anulada_em is not null then 'anulada' when c.id is null then 'pendente'
                 else 'conciliada' end as situacao
       from extrato_linhas e left join c on e.id = any(c.linha_ids)
      where e.conta_id = $1 order by e.data desc, e.id desc`,
    [contaId],
  );
  return rows.map(({ id, situacao, conciliacao, linhas, movs }) => [id, situacao, conciliacao, linhas, movs]);
}
