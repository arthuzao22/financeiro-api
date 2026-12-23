import type { Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import type { NovaRegra } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { historicoDe } from '../../aprovacoes/__tests__/apoio-da-central.js';
import {
  aprovar,
  type EmDecisao,
  type Mesa,
  mesa,
  novaPessoa,
  ok,
  type Pessoa,
  recusada,
  rejeitar,
  tituloAgora,
} from '../../aprovacoes/__tests__/apoio-de-decisoes.js';
import { enviar, novaEva } from '../../aprovacoes/__tests__/apoio-de-lote.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { lancarOk, regraNa } from './apoio-de-alcada.js';
import { auditoriasCompletas, comTotal, fotografar } from './apoio-de-edicao-com-alcada.js';
import { type Cena, editar, gravadoDo, percentual } from './apoio-de-edicao.js';
import { type Titulo, tituloDe } from './cenario-de-titulos.js';

/**
 * Apoio de reenviar o título rejeitado (S5.7; RN-12, D61 f, D64 g), com a massa do finance-analyst: R1 a
 * partir de R$ 5.000,00, N1 {Ana, Bia} e N2 {Davi}; Caio cria e reenvia; Ana rejeita; Eva é administradora.
 */

export interface MesaDoReenvio extends Mesa {
  readonly eva: Mesa['ana'];
}

export async function mesaDoReenvio(...niveis: Parameters<typeof mesa>): Promise<MesaDoReenvio> {
  const m = await mesa(...(niveis.length === 0 ? ([[[['ana', 'bia']], [['davi']]]] as const) : niveis));
  return { ...m, eva: await novaEva(m) };
}

/** Título de Caio que caiu na alçada, 100% Aluguel (o rateio acompanha a correção do valor). */
export async function lancarNaAlcada(m: Mesa, valor = '9000.00', extra: object = {}): Promise<EmDecisao> {
  const t = await lancarOk(m, valor, { rateio: percentual([m.ref.categorias[0], '100']), ...extra });
  expect(t.status).toBe('aguardando_aprovacao');
  const [s] = await historicoDe(m, m.caio, t.id);
  return { t, id: s?.id ?? '' };
}

/** Rejeita a pendente do título e o devolve como ficou. */
export async function rejeitada(m: Mesa, p: EmDecisao, por: Pessoa = m.ana): Promise<Titulo> {
  await ok(rejeitar(m, p.id, por));
  const t = await tituloAgora(m, p.t.id);
  expect(t.status).toBe('rejeitado');
  return t;
}

/** O ponto de partida dos cenários: o título já rejeitado por Ana. */
export async function tituloRejeitado(m: Mesa, valor?: string, extra?: object): Promise<Titulo> {
  return rejeitada(m, await lancarNaAlcada(m, valor, extra));
}

/** A mesma mesa, com outra pessoa editando. */
export const naSessaoDe = <M extends Mesa>(m: M, { sessao }: Pessoa): M => ({
  ...m,
  ref: { ...m.ref, sessao },
});

/** Edição aceita do rejeitado, que segue rejeitado, por quem está na sessão da mesa (Caio). */
export async function corrigir(m: Mesa, t: Titulo, corpo: object): Promise<Titulo> {
  const pedido = { id: t.id, corpo: { versao: t.versao, ...corpo } };
  const resposta = await editar(m.app, m.ref.sessao, pedido);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  const depois = tituloDe(resposta);
  expect(depois.status).toBe('rejeitado');
  return depois;
}

export const corrigirValor = async (m: Mesa, t: Titulo, valor: string): Promise<Titulo> =>
  corrigir(m, t, comTotal(t, valor));

export interface PedidoDeReenvio {
  readonly por: Pessoa;
  readonly versao?: number;
  readonly chave?: string;
}

export async function reenviar(
  cena: Cena,
  t: Pick<Titulo, 'id' | 'versao'>,
  { por, versao = t.versao, chave = novaChave('s57') }: PedidoDeReenvio,
): Promise<Response> {
  return enviar(cena, `/titulos/${t.id}/reenviar-aprovacao`, { por, corpo: { versao }, chave });
}

/** Tipo e payload dos eventos das solicitações do título, na ordem gravada. */
export async function eventosDaAprovacao(tituloId: string): Promise<{ tipo: string; payload: unknown }[]> {
  const { rows } = await dono.query<{ tipo: string; payload: unknown }>(
    `select tipo, payload from eventos_outbox
      where agregado_id in (select id from solicitacoes_aprovacao where titulo_id = $1) order by id`,
    [tituloId],
  );
  return rows;
}

const Gravado = z.object({
  titulo: z.record(z.string(), z.unknown()),
  parcelas: z.unknown(),
  rateio: z.unknown(),
});

/** O que o reenvio nunca muda: valor, competência, parcelas (e o que já foi baixado), rateio, impedidos. */
async function intocado(id: string): Promise<unknown> {
  const { titulo, parcelas, rateio } = Gravado.parse(await gravadoDo(id));
  const { status, versao, updated_at: mudadoEm, ...resto } = titulo;
  expect([status, versao, mudadoEm]).not.toContain(undefined);
  return { resto, parcelas, rateio };
}

/** Reenvia com sucesso e devolve o que mudou, conferindo o que vale para os dois caminhos. */
async function conferido(
  m: Mesa,
  t: Titulo,
  por: Pessoa,
): Promise<{ readonly depois: Titulo; readonly acoes: string[]; readonly eventos: unknown[] }> {
  const antes = await intocado(t.id);
  const foto = await fotografar(t.id);
  const auditadas = (await auditoriasCompletas(t.id)).length;
  const publicados = (await eventosDaAprovacao(t.id)).length;

  const resposta = await reenviar(m, t, { por });

  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  const depois = tituloDe(resposta);
  expect(depois).toMatchObject({ versao: t.versao + 1, aprovadoEm: null });
  expect(await intocado(t.id)).toEqual(antes);
  const { solicitacoes, ...resto } = await fotografar(t.id);
  expect(resto).toMatchObject({ aprovadoEm: null, editores: foto.editores, versao: t.versao + 1 });
  expect(solicitacoes.slice(0, -1)).toEqual(foto.solicitacoes);
  expect(depois.status).toBe(resto.status);
  const novas = (await auditoriasCompletas(t.id)).slice(auditadas);
  expect(new Set(novas.map((r) => r.transacao)).size).toBe(1);
  expect(new Set(novas.map((r) => r.usuario_id))).toEqual(new Set([por.usuarioId]));
  const eventos = (await eventosDaAprovacao(t.id)).slice(publicados);
  return { depois, acoes: novas.map((r) => r.acao), eventos };
}

export interface ReenvioEsperado {
  readonly por?: Pessoa;
  readonly regra?: { readonly id: string; readonly nome?: string };
}

/** "Pend.": outra solicitação pendente pela `regra`, no nível 1, sem decisões, com um evento só. */
export async function voltaParaAprovacao(
  m: Mesa,
  t: Titulo,
  { por = m.caio, regra = m.regra }: ReenvioEsperado = {},
): Promise<EmDecisao> {
  const { depois, acoes, eventos } = await conferido(m, t, por);
  const { status, solicitacoes } = await fotografar(t.id);
  const numero = solicitacoes.length;
  expect(status).toBe('aguardando_aprovacao');
  expect(solicitacoes.at(-1)).toEqual({
    ...{ numero, status: 'pendente', motivo: 'reenvio', nivel: 1, versao: 1, decisoes: 0 },
    regra: regra.id,
  });
  expect(depois.aprovacao).toMatchObject({
    situacao: 'pendente',
    regra: { id: regra.id, nome: regra.nome },
    nivelAtual: 1,
  });
  expect(acoes).toEqual(['aprovacao.abrir', 'titulo.reenviar']);
  expect(eventos).toEqual([
    { tipo: 'aprovacao.aberta', payload: { motivo: 'reenvio', autorId: por.usuarioId } },
  ]);
  const [atual] = await historicoDe(m, por, t.id);
  expect(atual).toMatchObject({ numero, status: 'pendente', motivo: 'reenvio', decisoes: [] });
  return { t: depois, id: atual?.id ?? '' };
}

/** "Dispensa": título aberto sem ninguém ter aprovado, solicitação `dispensada`, sem regra e sem evento. */
export async function dispensado(m: Mesa, t: Titulo, por: Pessoa = m.caio): Promise<Titulo> {
  const { depois, acoes, eventos } = await conferido(m, t, por);
  const { status, solicitacoes } = await fotografar(t.id);
  expect(status).toBe('aberto');
  expect(solicitacoes.at(-1)).toMatchObject({
    ...{ numero: solicitacoes.length, status: 'dispensada', motivo: 'reenvio' },
    ...{ nivel: null, regra: null, decisoes: 0 },
  });
  expect(acoes).toEqual(['aprovacao.dispensar', 'titulo.dispensar_aprovacao']);
  expect(eventos).toEqual([]);
  return depois;
}

/** "Nada muda": a recusa em "status código", com o título, a aprovação, a auditoria e o outbox iguais. */
export async function recusaDoReenvio(m: Mesa, t: Titulo, p: Partial<PedidoDeReenvio> = {}): Promise<string> {
  const antes = await eventosDaAprovacao(t.id);
  const { status, codigo } = await recusada(t, async () => reenviar(m, t, { por: m.caio, ...p }));
  expect(await eventosDaAprovacao(t.id)).toEqual(antes);
  return `${String(status)} ${codigo}`;
}

export const SEM_REGRA = '422 sem_regra_aplicavel';
export const DESLIGADAS = '422 aprovacoes_desligadas';

export const desativarRegras = async (m: Mesa): Promise<unknown> =>
  dono.query('update regras_aprovacao set ativo = false where organizacao_id = $1', [m.ref.empresa]);

/** Outra regra ativa, de um nível com Ana, salvo indicação. */
export async function outraRegra(
  m: Mesa,
  dados: Partial<Omit<NovaRegra, 'organizacaoId'>> & Pick<NovaRegra, 'niveis'>,
): Promise<{ readonly id: string; readonly nome: string }> {
  const { id, nome = '' } = await regraNa(m, { nome: 'Outra alçada', ...dados });
  return { id, nome };
}

const DO_PLANO = 'select plano_id from assinaturas_plataforma where id = $1';

/** Tira o módulo do plano da empresa, ou o põe de volta. */
export async function contratarAprovacoes(m: Mesa, contratado: boolean): Promise<void> {
  const comando = contratado
    ? `insert into plano_modulos (plano_id, modulo) select plano_id, 'aprovacoes' from (${DO_PLANO}) as p`
    : `delete from plano_modulos where modulo = 'aprovacoes' and plano_id = (${DO_PLANO})`;
  expect((await dono.query(comando, [m.assinaturaId])).rowCount).toBe(1);
}

/** O nível atual, aprovado por `por`. */
export const aprovadaPor = async (m: Mesa, p: EmDecisao, por: Pessoa): Promise<unknown> =>
  ok(aprovar(m, p.id, por));

/** Pessoa com `titulos.editar` a quem falta ver, e outra que só vê. */
export async function semPermissao(m: Mesa): Promise<{ readonly cega: Pessoa; readonly leitora: Pessoa }> {
  return {
    cega: await novaPessoa(m, { negadas: ['titulos.ver'] }),
    leitora: await novaPessoa(m, { papel: 'leitura', extras: [] }),
  };
}
