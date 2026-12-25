// Apoio da baixa com o teto de multa e juros aprovado (S6.4e2; D72 a, D74 e, D77 h). O pedido entra por SQL,
// na sessão de quem paga: a rota de pedir tem os próprios testes. Valores em centavos; as datas são as do
// parecer, três meses antes.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { aprovarPor, rejeitarPor } from '../../../infra/db/__tests__/cena-de-excesso.js';
import { sessaoDe } from '../../../infra/db/__tests__/cena-de-aprovacao.js';
import {
  inserirExcesso,
  inserirRegra,
  porPessoas,
  type RegraDoCenario,
  ultimaSolicitacao,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { comoApp, dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { assinar, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro, type MembroDeTeste } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  novoTitulo,
  pagarOk,
  type RecusaDaBaixa,
  recusada,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

export const EM_DIA = '2026-12-01';
export const DIA_11 = '2026-12-11';
export const DIA_21 = '2026-12-21';

export interface Sala extends CenaDePagamento {
  readonly aprovadora: MembroDeTeste;
  /** A R1: a partir de R$ 5.000,00, decide a aprovadora. */
  readonly regra: RegraDoCenario;
}

/** Empresa nova com o módulo e a R1. Quem paga cria os títulos e pede; a aprovadora decide. */
export async function novaSala(app: Express): Promise<Sala> {
  const cena = await cenaDePagamento({}, app);
  const { empresa: organizacaoId } = cena;
  await assinar({ organizacaoId }, { modulos: ['aprovacoes'] });
  const aprovadora = await criarMembro(organizacaoId, { papel: 'aprovador' });
  const niveis = [porPessoas(1, 1, [aprovadora.usuarioId])];
  const regra = await inserirRegra({ organizacaoId, valorMinimo: '5000.00', niveis });
  return { ...cena, aprovadora, regra };
}

export const reais = (centavos: bigint): string => Dinheiro.deCentavos(centavos).paraDecimal();

/** Principal mais encargos, metade multa e metade juros: os dois contam. */
export const corpoDe = (principal: bigint, encargos: bigint, extra: object = {}): object => ({
  valorPago: reais(principal + encargos),
  multa: reais(encargos / 2n),
  juros: reais(encargos - encargos / 2n),
  ...extra,
});

/** Título que não passou por aprovação; sem mais nada, sem multa nem juros previstos. */
export async function semAprovacao(
  sala: Sala,
  valores: readonly bigint[],
  extra: { readonly multaPct?: string } = {},
): Promise<TituloDaCena> {
  const parcelas = valores.map((valor) => ({ valor: reais(valor), vencimento: EM_DIA, ...extra }));
  const total = reais(valores.reduce((soma, valor) => soma + valor, 0n));
  return novoTitulo(sala, { total, parcelas, aprovado: false });
}

/** T2 do parecer: R$ 1.200,00 em 12 de R$ 100,00. */
export const t2 = async (sala: Sala): Promise<TituloDaCena> =>
  semAprovacao(
    sala,
    Array.from({ length: 12 }, () => 10_000n),
  );

export interface PedidoDeTeto {
  readonly teto: bigint;
  /** Índice da parcela (padrão: a primeira). */
  readonly parcela?: number;
}

/** Quem paga pede o teto: fica pendente. */
export async function pedirTeto(
  sala: Sala,
  { tituloId, parcelas }: TituloDaCena,
  { teto, parcela = 0 }: PedidoDeTeto,
): Promise<string> {
  const { empresa: organizacaoId, usuarioId, regra } = sala;
  const numero = ((await ultimaSolicitacao(tituloId))?.numero ?? 0) + 1;
  const daParcela = { organizacaoId, tituloId, parcelaId: parcelas[parcela] ?? '', regra, numero };
  const valores = { teto: reais(teto), limite: '0.00', previsto: '0.00', solicitantes: [usuarioId] };
  return comoApp(sessaoDe({ organizacaoId }, usuarioId), async (x) =>
    inserirExcesso({ ...daParcela, ...valores }, x),
  );
}

export async function rejeitarTeto(sala: Sala, solicitacaoId: string): Promise<void> {
  await rejeitarPor({ organizacaoId: sala.empresa, solicitacaoId }, sala.aprovadora.usuarioId);
}

export async function comTeto(sala: Sala, titulo: TituloDaCena, pedido: PedidoDeTeto): Promise<string> {
  const solicitacaoId = await pedirTeto(sala, titulo, pedido);
  await aprovarPor({ organizacaoId: sala.empresa, solicitacaoId }, sala.aprovadora.usuarioId);
  return solicitacaoId;
}

export interface Recusa {
  readonly limite: bigint;
  readonly informado: bigint;
  /** Só no título não aprovado. */
  readonly total?: bigint;
}

export const recusaDe = ({ limite, informado, total }: Recusa): RecusaDaBaixa => ({
  status: 422,
  codigo: total === undefined ? 'baixa_acima_do_aprovado' : 'encargos_exigem_aprovacao',
  detalhes: {
    limite: reais(limite),
    informado: reais(informado),
    excesso: reais(informado - limite),
    ...(total !== undefined && { totalComEncargos: reais(total) }),
  },
});

export interface Limiar {
  readonly principal: bigint;
  /** O maior encargo que passa. */
  readonly passa: bigint;
  /** O limite da recusa, um centavo acima. */
  readonly limite: bigint;
  /** Encargos já pagos na parcela. */
  readonly jaPago?: bigint;
  /** Total com encargos da recusa: só no título não aprovado. */
  readonly total?: bigint;
  /** Data, parcela. */
  readonly extra?: object;
}

/** Um centavo acima é recusado sem gravar nada; no limiar, paga. Devolve o título na versão nova. */
export async function noCentavo(sala: Sala, titulo: TituloDaCena, limiar: Limiar): Promise<TituloDaCena> {
  const { principal, passa, limite, jaPago = 0n, total, extra } = limiar;
  const acima = await recusada(sala, { titulo, corpo: corpoDe(principal, passa + 1n, extra) });
  const informado = jaPago + passa + 1n;
  expect(acima).toEqual(recusaDe({ limite, informado, ...(total !== undefined && { total }) }));
  return pagarNa(sala, titulo, corpoDe(principal, passa, extra));
}

/** Paga e devolve o título na versão nova. */
export async function pagarNa(sala: Sala, titulo: TituloDaCena, corpo: object): Promise<TituloDaCena> {
  return depoisDe(titulo, await pagarOk(sala, titulo, corpo));
}

/** O título na versão gravada agora, depois de mudança pelo banco ou por outra rota. */
export async function naVersaoAtual(titulo: TituloDaCena): Promise<TituloDaCena> {
  const { rows } = await dono.query<{ versao: number }>('select versao from titulos where id = $1', [
    titulo.tituloId,
  ]);
  return { ...titulo, versao: rows[0]?.versao ?? 0 };
}

/** POST em `/api/v1<caminho>` na sessão dada. */
export async function postarEm(
  { app }: Pick<Sala, 'app'>,
  sessao: SessaoWeb,
  pedido: { readonly caminho: string; readonly corpo: object; readonly chave?: string },
): Promise<Response> {
  const { caminho, corpo, chave = novaChave('teto') } = pedido;
  return request(app)
    .post(`/api/v1${caminho}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', chave)
    .send(corpo);
}
