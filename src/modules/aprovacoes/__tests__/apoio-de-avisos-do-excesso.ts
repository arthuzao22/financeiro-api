import { expect } from 'vitest';
import { z } from 'zod';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import { destinoDe, EVENTOS_DA_SOLICITACAO, eventosPara } from './apoio-de-avisos.js';
import type { Pessoa } from './apoio-de-decisoes.js';
import { type PedidoDeExcesso, pedirExcesso } from './apoio-de-excesso.js';
import { despachante, drenar, type Elenco, NOMES } from './apoio-do-elenco.js';

/**
 * Apoio dos avisos do pedido de excesso (S6.4d3; D61 g, D76). O pedido e a abertura entram por SQL, para
 * escolher a regra e quem pediu; aprovar, rejeitar, editar e cancelar são da rota, com os eventos de verdade.
 */

/** Grava os pedidos, com `aprovacao.aberta` na fila para cada um; devolve o id do último, o pendente. */
export async function pedirEPublicar(e: Elenco, t: Titulo, pedido: PedidoDeExcesso): Promise<string> {
  const id = await pedirExcesso(e.m, t, pedido);
  await dono.query(
    `insert into eventos_outbox (organizacao_id, tipo, agregado_tipo, agregado_id, payload)
     select s.organizacao_id, 'aprovacao.aberta', 'aprovacao', s.id,
            jsonb_build_object('motivo', s.motivo, 'autorId', s.solicitantes[cardinality(s.solicitantes)])
       from solicitacoes_aprovacao s
      where s.titulo_id = $1 and s.parcela_id is not null
        and not exists (select 1 from eventos_outbox o
                         where o.agregado_id = s.id and o.tipo = 'aprovacao.aberta')
      order by s.numero`,
    [t.id],
  );
  return id;
}

/** O worker publica tudo o que está na fila; nada pode falhar. */
export async function publicar(): Promise<void> {
  const { despachante: worker, rastreador } = despachante();
  const { entregues, falhas } = await drenar(worker);
  expect(entregues).toBeGreaterThan(0);
  expect([falhas, rastreador.erros]).toEqual([0, []]);
}

/** Entrega de novo os eventos do pedido, pelo destino do worker. */
export async function reentregar(e: Elenco, id: string): Promise<void> {
  const eventos = await eventosPara(e.empresa, EVENTOS_DA_SOLICITACAO);
  for (const evento of eventos.filter(({ agregadoId }) => agregadoId === id)) {
    await destinoDe(evento.tipo).entregar(evento);
  }
}

const Avisos = z.array(
  z.object({
    usuarioId: z.string(),
    organizacaoId: z.string().nullable(),
    tipo: z.string(),
    titulo: z.string(),
    corpo: z.string(),
    dados: z.record(z.string(), z.string()),
  }),
);
export type AvisoDoPedido = z.infer<typeof Avisos>[number];

/** Todos os avisos que citam a solicitação, no banco inteiro: ninguém recebe sem aparecer aqui. */
export async function avisosDo(id: string): Promise<AvisoDoPedido[]> {
  const { rows } = await dono.query(
    `select usuario_id as "usuarioId", organizacao_id as "organizacaoId", tipo, titulo, corpo, dados
       from notificacoes where dados ->> 'solicitacaoId' = $1 order by id`,
    [id],
  );
  return Avisos.parse(rows);
}

type Gente = Readonly<Record<string, Pick<Pessoa, 'usuarioId'>>>;

/** "tipo.nK nome" de cada aviso do pedido, em ordem alfabética; quem não é do elenco nem extra sai pelo id. */
export async function quemSoube(e: Elenco, id: string, extras: Gente = {}): Promise<string[]> {
  const gente: Gente = { ...Object.fromEntries(NOMES.map((nome) => [nome, e[nome]])), ...extras };
  const nomeDe = (usuarioId: string): string =>
    Object.keys(gente).find((nome) => gente[nome]?.usuarioId === usuarioId) ?? usuarioId;
  const avisos = await avisosDo(id);
  return avisos.map(({ tipo, dados, usuarioId }) => `${tipo}${nivelDe(dados)} ${nomeDe(usuarioId)}`).sort();
}

const nivelDe = ({ nivel }: AvisoDoPedido['dados']): string => (nivel === undefined ? '' : `.n${nivel}`);

/** Nenhum aviso do pedido fala do título como decidido, manda reaplicar a regra nem traz valor. */
export function conferirTextos(avisos: readonly AvisoDoPedido[], parcela: number): void {
  expect(avisos.length).toBeGreaterThan(0);
  for (const { titulo, corpo } of avisos) {
    expect(titulo).toContain(`arcela ${String(parcela)} do título "Compra de insumos"`);
    expect(titulo).toMatch(/excesso de multa e juros/);
    const texto = `${titulo} ${corpo}`;
    expect(texto).not.toMatch(/título ("[^"]*" )?(foi )?(aprovado|rejeitado)|reaplique/i);
    expect(texto).not.toMatch(/R\$|\d[.,]\d{2}/);
  }
}
