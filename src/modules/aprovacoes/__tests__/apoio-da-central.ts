import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import type { NivelDoRetrato } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { comoDonoEmTransacao, dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { regraNa } from '../../titulos/__tests__/apoio-de-alcada.js';
import { type Cena, type Recusa, recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import { SolicitacaoDeAprovacaoSchema } from '../openapi/central-de-aprovacoes.respostas.js';
import { SolicitacaoDoHistoricoSchema } from '../openapi/historico-de-aprovacao.respostas.js';
import type { Mesa, Pessoa } from './apoio-de-decisoes.js';

/**
 * Apoio das leituras de aprovação (S5.5c; RN-08, D61, D65 d): GET /aprovacoes e
 * GET /titulos/:id/aprovacoes, com a resposta sempre conferida no contrato.
 */

const Lista = z
  .object({
    dados: z.array(SolicitacaoDeAprovacaoSchema.strict()),
    meta: z.object({ proximoCursor: z.string().nullable() }).strict(),
  })
  .strict();
const Historico = z.object({ dados: z.array(SolicitacaoDoHistoricoSchema.strict()) }).strict();

export type Pagina = z.infer<typeof Lista>;
export type NoHistorico = z.infer<typeof SolicitacaoDoHistoricoSchema>;

export async function pedir(cena: Cena, por: Pessoa, caminho: string): Promise<Response> {
  return request(cena.app).get(`/api/v1${caminho}`).set('Cookie', `sid=${por.sessao.sid}`);
}

async function pedirOk(cena: Cena, por: Pessoa, caminho: string): Promise<unknown> {
  const resposta = await pedir(cena, por, caminho);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return resposta.body;
}

/** `consulta` com o `?`. */
export async function central(cena: Cena, por: Pessoa, consulta = ''): Promise<Pagina> {
  return Lista.parse(await pedirOk(cena, por, `/aprovacoes${consulta}`));
}

export async function idsNaCentral(cena: Cena, por: Pessoa, consulta = ''): Promise<string[]> {
  return (await central(cena, por, consulta)).dados.map((s) => s.id);
}

/** Recusa da lista: "status código". */
export async function recusaDaCentral(cena: Cena, por: Pessoa, consulta = ''): Promise<string> {
  const { status, codigo }: Recusa = recusaDe(await pedir(cena, por, `/aprovacoes${consulta}`));
  return `${String(status)} ${codigo}`;
}

const LIMITE_DE_PAGINAS = 30;

/** Os ids de cada página, seguindo o cursor até o fim. */
export async function paginas(
  cena: Cena,
  por: Pessoa,
  { limite, filtros = '' }: { readonly limite: number; readonly filtros?: string },
): Promise<string[][]> {
  const lidas: string[][] = [];
  let cursor: string | null = '';
  while (cursor !== null && lidas.length < LIMITE_DE_PAGINAS) {
    const apos: string = cursor === '' ? '' : `&cursor=${cursor}`;
    const pagina: Pagina = await central(cena, por, `?limite=${String(limite)}${filtros}${apos}`);
    lidas.push(pagina.dados.map((s) => s.id));
    cursor = pagina.meta.proximoCursor;
  }
  expect(cursor).toBeNull();
  return lidas;
}

export async function historicoDe(cena: Cena, por: Pessoa, tituloId: string): Promise<NoHistorico[]> {
  return Historico.parse(await pedirOk(cena, por, `/titulos/${tituloId}/aprovacoes`)).dados;
}

/** Troca `created_at` como dono, sem os gatilhos: nenhuma rota escolhe o instante da abertura. */
export async function abertasEm(quando: readonly (readonly [id: string, instante: string])[]): Promise<void> {
  await comoDonoEmTransacao(async (c) => {
    await c.query(`set local session_replication_role = 'replica'`);
    for (const [id, instante] of quando) {
      await c.query('update solicitacoes_aprovacao set created_at = $2 where id = $1', [id, instante]);
    }
  });
}

/** Troca a regra da mesa por outra, só com estes níveis. */
export async function comNiveis(m: Mesa, ...niveis: readonly NivelDoRetrato[]): Promise<Mesa> {
  await dono.query('update regras_aprovacao set ativo = false where id = $1', [m.regra.id]);
  const { id, nome = '' } = await regraNa(m, { nome: 'Alçada nova', niveis });
  return { ...m, regra: { id, nome } };
}
