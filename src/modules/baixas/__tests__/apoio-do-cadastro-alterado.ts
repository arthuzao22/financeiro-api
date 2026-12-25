// Apoio do aviso de cadastro alterado (S6.4g2; D60 g, D79), tudo pela rota: a pessoa, o título e a aprovação.
import type { Express } from 'express';
import { expect } from 'vitest';
import { z } from 'zod';
import { ultimaSolicitacao } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import {
  comoDonoEmTransacao,
  dono,
  inserirPessoa,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { entrar, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { agir, alterar, DetalhadaResposta, obter } from '../../pessoas/__tests__/cenario-de-pessoas.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { ler, manual, parcela } from '../../titulos/__tests__/apoio-de-edicao.js';
import { criar, type Titulo, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import { aprovadoPelaRota, aprovar, type Decisao } from './apoio-do-pedido-de-excesso.js';
import { EM_DIA, novaSala, reais, type Sala } from './apoio-do-teto.js';
import type { TituloDaCena } from './cenario-da-rota-de-baixas.js';

export interface Mesa extends Sala {
  /** A aprovadora da R1, logada. */
  readonly por: SessaoWeb;
}

/** Empresa nova: dois logins dos trinta do app. */
export async function novaMesa(app: Express): Promise<Mesa> {
  const sala = await novaSala(app);
  return { ...sala, por: await entrar(app, sala.aprovadora.email) };
}

/** A mesma empresa, com outro fornecedor: o cadastro de um caso não aparece no outro. */
export async function comFornecedor(mesa: Mesa): Promise<Mesa> {
  const { empresa: organizacaoId } = mesa;
  return { ...mesa, pessoaId: await inserirPessoa({ organizacaoId, ehFornecedor: true }) };
}

async function versaoDaPessoa({ app, sessao, pessoaId }: Mesa): Promise<number> {
  return DetalhadaResposta.parse(statusDe(await obter(app, sessao, pessoaId), 200).body).dados.versao;
}

export async function mudarPessoa(mesa: Mesa, mudanca: object): Promise<void> {
  const { app, sessao, pessoaId } = mesa;
  const versao = await versaoDaPessoa(mesa);
  statusDe(await alterar(app, sessao, pessoaId).send({ versao, ...mudanca }), 200);
}

export async function agirNaPessoa(mesa: Mesa, acao: 'ativar' | 'desativar'): Promise<void> {
  const { app, sessao, pessoaId: id } = mesa;
  statusDe(await agir(app, sessao, { id, acao, versao: await versaoDaPessoa(mesa) }), 200);
}

export const PIX_NOVO = 'golpe@exemplo.com.br';
export const trocarPix = async (mesa: Mesa, chavePix = PIX_NOVO): Promise<void> =>
  mudarPessoa(mesa, { dadosBancarios: { tipoChavePix: 'email', chavePix } });

/** Título a pagar de uma parcela; a R1 vale a partir de R$ 5.000,00. */
export async function lancar(mesa: Mesa, centavos: bigint): Promise<Titulo> {
  const valor = reais(centavos);
  const corpo = {
    tipo: 'pagar',
    pessoaId: mesa.pessoaId,
    descricao: 'Compra de insumos',
    competencia: '2026-12',
    parcelamento: manual(parcela(valor, EM_DIA)),
    rateio: { modo: 'percentual', linhas: [{ categoriaId: mesa.categoriaId, percentual: '100' }] },
  };
  return tituloDe(statusDe(await criar(mesa.app, mesa.sessao, corpo), 201));
}

/** R$ 6.000,00 em duas parcelas iguais, aprovado pela rota. */
export const aprovado = async (mesa: Mesa): Promise<TituloDaCena> =>
  aprovadoPelaRota(mesa, { valores: [300_000n, 300_000n], por: mesa.por });

export async function solicitacaoDo(tituloId: string): Promise<string> {
  const ultima = await ultimaSolicitacao(tituloId);
  if (ultima === null) throw new Error('o título não tem solicitação');
  return ultima.id;
}

/** Aprova o nível atual da última solicitação; `versao` sobe 1 a cada nível. */
export async function aprovarNivel(
  mesa: Mesa,
  tituloId: string,
  { por = mesa.por, versao = 1 }: Partial<Omit<Decisao, 'id'>> = {},
): Promise<void> {
  statusDe(await aprovar(mesa, { id: await solicitacaoDo(tituloId), por, versao }), 200);
}

export async function tituloAgora({ app, sessao, ...mesa }: Mesa, tituloId: string): Promise<Titulo> {
  const { empresa, usuarioId, pessoaId, contaId, categoriaId } = mesa;
  const categorias = [categoriaId, categoriaId] as const;
  const ref = { empresa, usuarioId, sessao, pessoaId, contaId, categorias, centroId: '' };
  return tituloDe(statusDe(await ler({ app, ref }, tituloId), 200));
}

/** O status e o aviso do título, lidos agora. */
export async function situacao(mesa: Mesa, tituloId: string): Promise<readonly [string, boolean]> {
  const { status, cadastroAlterado } = await tituloAgora(mesa, tituloId);
  return [status, cadastroAlterado];
}

/** Grava um estado que os gatilhos não deixam nascer; eles voltam antes do COMMIT. */
export async function forcar(id: string, mudanca: string, gatilhos: readonly string[]): Promise<void> {
  await comoDonoEmTransacao(async (x) => {
    for (const gatilho of gatilhos) await x.query(`alter table titulos disable trigger ${gatilho}`);
    await x.query(`update titulos set ${mudanca} where id = $1`, [id]);
    for (const gatilho of gatilhos) await x.query(`alter table titulos enable trigger ${gatilho}`);
  });
}

const Texto = z.string();

/** Tudo que a empresa guardou de auditoria, idempotência, eventos e avisos, em texto. */
export async function guardadoNa({ empresa, usuarioId, aprovadora }: Mesa): Promise<Record<string, string>> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select (select string_agg(to_jsonb(a)::text, ' ') from auditoria_logs a where organizacao_id = $1) as auditoria,
            (select string_agg(to_jsonb(i)::text, ' ') from idempotencia i
              where usuario_id = any($2::uuid[])) as idempotencia,
            (select string_agg(to_jsonb(e)::text, ' ') from eventos_outbox e where organizacao_id = $1) as eventos,
            (select string_agg(to_jsonb(n)::text, ' ') from notificacoes n where organizacao_id = $1) as avisos`,
    [empresa, [usuarioId, aprovadora.usuarioId]],
  );
  expect(rows).toHaveLength(1);
  // Nulo aqui seria procurar o vazamento onde não há nada.
  return z.record(Texto, Texto.min(1)).parse(rows[0]);
}
