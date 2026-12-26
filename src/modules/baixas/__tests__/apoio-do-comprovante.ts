// Apoio do comprovante da baixa (S6.4f2; D74 i, D78): anexar, tirar, estornar e o que ficou gravado.
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { type EmpresaDoLivro, estornoDe, lancarUm } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { banco, erroDe, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { arquivoNa } from '../../titulos/__tests__/apoio-de-documentos.js';
import { postarEm } from './apoio-do-teto.js';
import {
  type CenaDePagamento,
  gravadoNa,
  novaConta,
  type RecusaDaBaixa,
  type Registrada,
  ROTA,
} from './cenario-da-rota-de-baixas.js';

/** Id de coisa nenhuma. */
export const FANTASMA = '019b0000-0000-7000-8000-0000000000ff';

export const comprovanteNa = async ({ empresa }: CenaDePagamento): Promise<string> =>
  arquivoNa(empresa, { categoria: 'anexo_baixa' });

/** Sem sessão, a de quem paga na cena. */
export async function anexar(
  cena: CenaDePagamento,
  tituloId: string,
  { sessao = cena.sessao, ...corpo }: { readonly sessao?: SessaoWeb; readonly [campo: string]: unknown },
): Promise<Response> {
  return postarEm(cena, sessao, { caminho: `/titulos/${tituloId}/anexos`, corpo });
}

export interface ComprovanteDe {
  readonly arquivoId: string;
  readonly movimentacaoId: string;
  readonly sessao?: SessaoWeb;
}

export const comprovar = async (
  cena: CenaDePagamento,
  tituloId: string,
  comprovante: ComprovanteDe,
): Promise<Response> => anexar(cena, tituloId, { tipo: 'comprovante', ...comprovante });

export async function tirar(
  cena: CenaDePagamento,
  tituloId: string,
  { anexoId, sessao = cena.sessao }: { readonly anexoId: string; readonly sessao?: SessaoWeb },
): Promise<Response> {
  return request(cena.app)
    .delete(`${ROTA}/${tituloId}/anexos/${anexoId}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', novaChave('comprovante'))
    .send();
}

/** Escrita recusada: devolve o erro e prova que nada mudou na empresa. */
export async function semGravar(
  cena: CenaDePagamento,
  acao: () => Promise<Response>,
): Promise<RecusaDaBaixa> {
  const antes = await gravadoNa(cena);
  const resposta = await acao();
  expect(resposta.status, JSON.stringify(resposta.body)).toBeGreaterThanOrEqual(400);
  expect(await gravadoNa(cena)).toEqual(antes);
  const { codigo, detalhes } = erroDe(resposta);
  return { status: resposta.status, codigo, detalhes };
}

/** `201`, ou `422 codigo`. */
export const resultado = (resposta: Response): string =>
  resposta.status < 400 ? String(resposta.status) : `${String(resposta.status)} ${erroDe(resposta).codigo}`;

export interface Vinculo {
  readonly id: string;
  readonly arquivo: string;
  /** A movimentação; nulo no anexo comum. */
  readonly baixa: string | null;
  readonly ativo: boolean;
}

/** Todos os vínculos do título, desvinculados inclusive, na ordem em que nasceram. */
export async function vinculosDe(tituloId: string): Promise<Vinculo[]> {
  const { rows } = await dono.query<Vinculo>(
    `select id, arquivo_id as arquivo, movimentacao_id as baixa, desvinculado_em is null as ativo
       from titulo_anexos where titulo_id = $1 order by created_at, id`,
    [tituloId],
  );
  return rows;
}

/** O id do vínculo ativo do arquivo no título. */
export async function anexoDo(tituloId: string, arquivoId: string): Promise<string> {
  const vinculos = await vinculosDe(tituloId);
  const id = vinculos.find(({ arquivo, ativo }) => ativo && arquivo === arquivoId)?.id;
  if (id === undefined) throw new Error('o arquivo não está ligado ao título');
  return id;
}

/** A empresa da cena como os apoios do livro a pedem, com uma segunda conta. */
export async function noLivro(cena: CenaDePagamento): Promise<EmpresaDoLivro> {
  const { empresa, usuarioId, pessoaId, categoriaId, contaId } = cena;
  const outraContaId = await novaConta(empresa, '0.00');
  const base = { organizacaoId: empresa, usuarioId, pessoaId, categoriaId, contaId };
  return { ...base, outraContaId, aPagar: '', aReceber: '' };
}

/** A baixa simples ou a múltipla, como a rota a devolveu. */
interface BaixaAEstornar {
  readonly baixa: Pick<Registrada['baixa'], 'id' | 'contaId' | 'valorPago' | 'dataEfetiva'>;
}

/** Estorna a baixa por SQL, sem a rota (essa é `pedirEstorno`); parcela e título voltam. Devolve o id do estorno. */
export async function estornar(cena: CenaDePagamento, { baixa }: BaixaAEstornar): Promise<string> {
  const { id, contaId, valorPago: valor, dataEfetiva: data } = baixa;
  return lancarUm(await noLivro(cena), estornoDe({ id, contaId, valor }, { data }));
}

/** `quantos` anexos comuns ativos gravados pelo sistema, cada um com o seu arquivo. */
export async function anexosComuns(cena: CenaDePagamento, tituloId: string, quantos: number): Promise<void> {
  const { empresa, usuarioId } = cena;
  const arquivos: string[] = [];
  for (let n = 0; n < quantos; n += 1) arquivos.push(await arquivoNa(empresa));
  await banco.comSistema(async (tx) => {
    for (const arquivoId of arquivos) {
      await tx.$executeRaw`
        INSERT INTO titulo_anexos (id, organizacao_id, titulo_id, arquivo_id, tipo, vinculado_por)
        VALUES (${novoUuidV7()}::uuid, ${empresa}::uuid, ${tituloId}::uuid, ${arquivoId}::uuid, 'outro',
                ${usuarioId}::uuid)`;
    }
  });
}
