// Apoio da pessoa da época (S6.F3; D87): o título, já sem baixa viva, muda de pessoa pela rota.
import type { Response } from 'supertest';
import { dono, inserirPessoa } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import type { Cena } from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { noBanco } from '../../baixas/__tests__/apoio-do-estorno.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar } from '../../titulos/__tests__/apoio-de-edicao.js';

export const outraPessoa = async ({ empresa }: Cena): Promise<string> =>
  inserirPessoa({ organizacaoId: empresa, ehFornecedor: true });

export interface Troca {
  readonly tituloId: string;
  /** A que o cliente leu. */
  readonly versao: number;
  readonly pessoaId: string;
}

export async function pedirTroca(cena: Cena, { tituloId, versao, pessoaId }: Troca): Promise<Response> {
  const corpo = { versao, pessoaId, justificativa: 'Fornecedor errado no lançamento' };
  return editar(cena.app, cena.sessao, { id: tituloId, corpo });
}

/** Sem `pessoaId`, uma nova. */
export async function trocarPessoa(cena: Cena, tituloId: string, pessoaId?: string): Promise<string> {
  const para = pessoaId ?? (await outraPessoa(cena));
  const { versao } = await noBanco(tituloId);
  statusDe(await pedirTroca(cena, { tituloId, versao, pessoaId: para }), 200);
  return para;
}

/** A pessoa de cada linha do livro da empresa, na ordem em que nasceram. */
export async function pessoasNoLivro({ empresa }: Cena): Promise<(string | null)[]> {
  const { rows } = await dono.query<{ pessoa: string | null }>(
    'select pessoa_id as pessoa from movimentacoes where organizacao_id = $1 order by id',
    [empresa],
  );
  return rows.map(({ pessoa }) => pessoa);
}

export async function pessoaDoTitulo(tituloId: string): Promise<string | undefined> {
  const { rows } = await dono.query<{ pessoa: string }>(
    'select pessoa_id as pessoa from titulos where id = $1',
    [tituloId],
  );
  return rows[0]?.pessoa;
}
