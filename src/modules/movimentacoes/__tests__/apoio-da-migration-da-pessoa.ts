// Apoio do preenchimento da 08h (movimentacoes_pessoa): o SQL da própria migration sobre o livro de uma
// empresa como era antes dela. Tudo é desfeito.
import { readFileSync } from 'node:fs';
import { comoDonoEmTransacao, type Executor } from '../../../infra/db/__tests__/cenario-de-cadastros.js';

const migration = readFileSync(
  new URL('../../../../prisma/migrations/20261226150000_movimentacoes_pessoa/migration.sql', import.meta.url),
  'utf8',
);
const LIGA = 'ALTER TABLE movimentacoes ENABLE TRIGGER movimentacoes_imutavel;';
const DESLIGA = 'ALTER TABLE movimentacoes DISABLE TRIGGER movimentacoes_imutavel;';
export const PREENCHIMENTO = migration.slice(
  migration.indexOf(DESLIGA),
  migration.indexOf(LIGA) + LIGA.length,
);
export const DAS_BAIXAS = 'WHERE m.tipo IN';

export type Pessoas = ReadonlyMap<string, string | null>;

export async function pessoasNo(x: Executor, empresa: string): Promise<Pessoas> {
  const { rows } = await x.query<{ id: string; pessoa: string | null }>(
    'select id, pessoa_id as pessoa from movimentacoes where organizacao_id = $1',
    [empresa],
  );
  return new Map(rows.map(({ id, pessoa }) => [id, pessoa]));
}

/** Volta o livro da empresa ao que era, muda o que vier em `antes`, preenche, lê e desfaz. */
export async function preencher(
  empresa: string,
  antes: (x: Executor) => Promise<unknown> = async () => Promise.resolve(),
): Promise<Pessoas> {
  const desfazer = new Error('desfazer');
  let lidas: Pessoas = new Map();
  const tentativa = comoDonoEmTransacao(async (x) => {
    await x.query('alter table movimentacoes drop constraint movimentacoes_pessoa_ck');
    await x.query(DESLIGA);
    await x.query('update movimentacoes set pessoa_id = null where organizacao_id = $1', [empresa]);
    await antes(x);
    await x.query(
      PREENCHIMENTO.replaceAll(DAS_BAIXAS, `WHERE m.organizacao_id = '${empresa}' AND m.tipo IN`),
    );
    lidas = await pessoasNo(x, empresa);
    throw desfazer;
  });
  await tentativa.catch((erro: unknown) => {
    if (erro !== desfazer) throw erro;
  });
  return lidas;
}
