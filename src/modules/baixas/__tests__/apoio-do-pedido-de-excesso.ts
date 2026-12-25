// Apoio de POST /titulos/:id/baixas/excesso (S6.4e3; D71 a D77): pedir, decidir, trocar a parcela e lançar título
// aprovado, tudo pela rota. Valores em centavos.
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import {
  inserirRegra,
  type NovaRegra,
  porPessoas,
  type RegraDoCenario,
  ultimaSolicitacao,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { entrar, erroDe, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  criarMembro,
  type MembroDeTeste,
  type OpcoesDoMembro,
} from '../../equipe/__tests__/cenario-de-equipe.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { ativas, editar, manual, parcela } from '../../titulos/__tests__/apoio-de-edicao.js';
import { criar, type Titulo, tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import { PedidoDeExcessoSchema } from '../openapi/pedido-de-excesso.respostas.js';
import { EM_DIA, postarEm, reais, type Sala } from './apoio-do-teto.js';
import { gravadoNa, type RecusaDaBaixa, type TituloDaCena } from './cenario-da-rota-de-baixas.js';

const Resposta = z.object({ dados: PedidoDeExcessoSchema.strict() }).strict();
export type Pedido = z.infer<typeof PedidoDeExcessoSchema>;

export interface OpcoesDoPedido {
  /** Padrão: quem paga na sala. */
  readonly sessao?: SessaoWeb;
  readonly chave?: string;
}

/** Sem o que vier em `corpo`: a 1ª parcela, a conta da sala, a versão do título e o vencimento. */
export async function pedir(
  sala: Sala,
  { titulo, corpo }: { readonly titulo: TituloDaCena; readonly corpo: object },
  { sessao = sala.sessao, chave = novaChave('excesso') }: OpcoesDoPedido = {},
): Promise<Response> {
  const { tituloId, versao, parcelas } = titulo;
  const base = { versao, parcelaId: parcelas[0], contaId: sala.contaId, dataEfetiva: EM_DIA };
  return postarEm(sala, sessao, {
    caminho: `/titulos/${tituloId}/baixas/excesso`,
    corpo: { ...base, ...corpo },
    chave,
  });
}

/** O corpo do 201, sem campo a mais. */
export const pedidoDe = (resposta: Response): Pedido => Resposta.parse(statusDe(resposta, 201).body).dados;

export async function pedirOk(
  sala: Sala,
  alvo: { readonly titulo: TituloDaCena; readonly corpo: object },
  sessao: SessaoWeb = sala.sessao,
): Promise<Pedido> {
  return pedidoDe(await pedir(sala, alvo, { sessao }));
}

/** Tudo que o pedido pode mudar na empresa: o que a baixa muda, as solicitações e as decisões. */
export async function gravadoComPedidos(sala: Sala): Promise<unknown> {
  const { rows } = await dono.query<{ gravado: unknown }>(
    `select jsonb_build_object(
       'solicitacoes', (select jsonb_agg(to_jsonb(s) order by s.id) from solicitacoes_aprovacao s
                         where s.organizacao_id = $1),
       'decisoes', (select count(*) from aprovacao_decisoes where organizacao_id = $1)) as gravado`,
    [sala.empresa],
  );
  return [await gravadoNa(sala), rows[0]?.gravado];
}

/** Pedido recusado: devolve o erro e prova que nada mudou na empresa. */
export async function pedidoRecusado(
  sala: Sala,
  alvo: { readonly titulo: TituloDaCena; readonly corpo: object },
  opcoes: OpcoesDoPedido = {},
): Promise<RecusaDaBaixa> {
  const antes = await gravadoComPedidos(sala);
  const resposta = await pedir(sala, alvo, opcoes);
  expect(resposta.status, JSON.stringify(resposta.body)).toBeGreaterThanOrEqual(400);
  expect(await gravadoComPedidos(sala)).toEqual(antes);
  const { codigo, detalhes } = erroDe(resposta);
  return { status: resposta.status, codigo, detalhes };
}

export const DESNECESSARIO = { status: 422, codigo: 'excesso_desnecessario' };

export interface Decisao {
  readonly id: string;
  readonly por: SessaoWeb;
  /** Padrão: 1, a de quem ainda não teve decisão. */
  readonly versao?: number;
}

export const aprovar = async (sala: Sala, { id, por, versao = 1 }: Decisao): Promise<Response> =>
  postarEm(sala, por, { caminho: `/aprovacoes/${id}/aprovar`, corpo: { versao } });

export const rejeitar = async (sala: Sala, { id, por, versao = 1 }: Decisao): Promise<Response> =>
  postarEm(sala, por, {
    caminho: `/aprovacoes/${id}/rejeitar`,
    corpo: { versao, justificativa: 'Valor acima do contrato' },
  });

export async function solicitantesDe(id: string): Promise<unknown> {
  const { rows } = await dono.query<{ quem: unknown }>(
    'select solicitantes as quem from solicitacoes_aprovacao where id = $1',
    [id],
  );
  return rows[0]?.quem;
}

export type MembroLogado = MembroDeTeste & { readonly sessao: SessaoWeb };

/** Mais uma pessoa logada; padrão, paga, edita e decide. */
export async function novoMembro(
  { app, empresa }: Pick<Sala, 'app' | 'empresa'>,
  opcoes: OpcoesDoMembro = {},
): Promise<MembroLogado> {
  const membro = await criarMembro(empresa, { papel: 'admin_empresa', ...opcoes });
  return { ...membro, sessao: await entrar(app, membro.email) };
}

/** Regra em que cada nível é de uma pessoa só. */
export async function regraPara(
  sala: Sala,
  quem: readonly Pick<MembroDeTeste, 'usuarioId'>[],
  dados: Partial<NovaRegra> = {},
): Promise<RegraDoCenario> {
  const niveis = quem.map(({ usuarioId }, i) => porPessoas(i + 1, 1, [usuarioId]));
  return inserirRegra({ organizacaoId: sala.empresa, niveis, ...dados });
}

export async function desativarRegra(regra: RegraDoCenario): Promise<void> {
  await dono.query('update regras_aprovacao set ativo = false where id = $1', [regra.id]);
}

/** O título na versão que a rota devolveu, só com as parcelas não canceladas, por número. */
export const emVigor = (titulo: Titulo): TituloDaCena => ({
  tituloId: titulo.id,
  versao: titulo.versao,
  parcelas: ativas(titulo).map(({ id }) => id),
});

/** A edição troca todas as parcelas por novas, com estes valores. */
export async function trocarParcelas(
  { app }: Sala,
  { tituloId, versao }: TituloDaCena,
  { por, valores }: { readonly por: SessaoWeb; readonly valores: readonly bigint[] },
): Promise<TituloDaCena> {
  const parcelamento = manual(...valores.map((valor) => parcela(reais(valor), EM_DIA)));
  const justificativa = 'Fornecedor refez a cobrança';
  const corpo = { versao, parcelamento, justificativa, confirmarDuplicidade: true };
  return emVigor(tituloDe(statusDe(await editar(app, por, { id: tituloId, corpo }), 200)));
}

/** Título de parcelas iguais para 01/12/2026, com 2% de multa e 1% ao mês, aprovado pela rota. */
export async function aprovadoPelaRota(
  sala: Sala,
  { valores, por }: { readonly valores: readonly bigint[]; readonly por: SessaoWeb },
): Promise<TituloDaCena> {
  const total = reais(valores.reduce((soma, valor) => soma + valor, 0n));
  const corpo = {
    tipo: 'pagar',
    pessoaId: sala.pessoaId,
    descricao: 'Compra de insumos',
    competencia: '2026-12',
    contaPrevistaId: sala.contaId,
    parcelamento: manual(...valores.map((valor) => parcela(reais(valor), EM_DIA))),
    rateio: { modo: 'valor', linhas: [{ categoriaId: sala.categoriaId, valor: total }] },
    encargos: { multa: '2', jurosAoMes: '1' },
  };
  const titulo = emVigor(tituloDe(statusDe(await criar(sala.app, sala.sessao, corpo), 201)));
  const { id = '' } = (await ultimaSolicitacao(titulo.tituloId)) ?? {};
  statusDe(await aprovar(sala, { id, por }), 200);
  return { ...titulo, versao: titulo.versao + 1 };
}
