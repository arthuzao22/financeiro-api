// POST /titulos/:id/baixas pela rota (S6.4b). As datas do parecer do finance-analyst recuam três meses (vence em
// 01/12/2026, terça-feira), para caberem no passado do relógio real: a contagem dos dias de atraso é a mesma.
import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import { z } from 'zod';
import {
  dono,
  inserirAnalitica,
  inserirConta,
  inserirPessoa,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  inserirTituloCompleto,
  levarTituloA,
  type ParcelaDoTitulo,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { erroDe, novaApp, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { cenario, type OpcoesDoCenario } from '../../equipe/__tests__/cenario-de-equipe.js';
import { BaixaRegistradaSchema } from '../openapi/baixas.respostas.js';

export const ROTA = '/api/v1/titulos';

export interface CenaDePagamento {
  readonly app: Express;
  readonly sessao: SessaoWeb;
  readonly empresa: string;
  readonly usuarioId: string;
  readonly pessoaId: string;
  readonly categoriaId: string;
  /** Saldo de R$ 10.000,00 e corte em 01/01/2026. */
  readonly contaId: string;
}

/** As funções dos três encargos, a pagar e a receber. Escritas aqui: tiradas do domínio, não provariam a troca. */
const FUNCOES = [
  'juros_pagos',
  'multa_paga',
  'desconto_obtido',
  'juros_recebidos',
  'multa_recebida',
  'desconto_concedido',
];

export async function novaConta(empresa: string, saldo: string, ativo = true): Promise<string> {
  return inserirConta({ organizacaoId: empresa, saldoInicial: saldo, saldoAtual: saldo, ativo });
}

/** Cada app abre o próprio pool (o Postgres local tem 100 conexões) e aceita 30 logins por IP. */
const CENAS_POR_APP = 10;
const emUso: { app: Express | null; cenas: number } = { app: null, cenas: 0 };

function appDaCena(): Express {
  if (emUso.app === null || emUso.cenas >= CENAS_POR_APP) {
    emUso.app = novaApp();
    emUso.cenas = 0;
  }
  emUso.cenas += 1;
  return emUso.app;
}

/** Empresa nova com quem paga logado, a conta, o fornecedor e as categorias dos encargos. */
export async function cenaDePagamento(
  opcoes: OpcoesDoCenario = {},
  app: Express = appDaCena(),
): Promise<CenaDePagamento> {
  const { empresa, ator, sessao } = await cenario(app, opcoes);
  for (const funcao of FUNCOES) {
    const id = await inserirAnalitica({ organizacaoId: empresa, natureza: 'financeira' });
    await dono.query('update categorias set funcao = $2 where id = $1', [id, funcao]);
  }
  return {
    app,
    sessao,
    empresa,
    usuarioId: ator.usuarioId,
    pessoaId: await inserirPessoa({ organizacaoId: empresa, ehFornecedor: true }),
    categoriaId: await inserirAnalitica({ organizacaoId: empresa }),
    contaId: await novaConta(empresa, '10000.00'),
  };
}

export interface TituloDaCena {
  readonly tituloId: string;
  readonly parcelas: readonly string[];
  readonly versao: number;
}

export interface OpcoesDoTitulo {
  readonly tipo?: 'pagar' | 'receber';
  readonly total?: string;
  /** Padrão: 12/2026. */
  readonly competencia?: string;
  readonly parcelas?: readonly ParcelaDoTitulo[];
  /** Padrão: passou por aprovação em 05/12/2026 (a D69 vale). */
  readonly aprovado?: boolean;
}

/** T do parecer: R$ 1.000,00 para 01/12/2026, multa de 2% e juros de 1% ao mês. */
export const PARCELA_T = { valor: '1000.00', vencimento: '2026-12-01', multaPct: '2', jurosMesPct: '1' };

const TITULO_PADRAO = {
  tipo: 'pagar',
  total: '1000.00',
  competencia: '2026-12-01',
  parcelas: [PARCELA_T],
  aprovado: true,
} as const;

export async function novoTitulo(cena: CenaDePagamento, opcoes: OpcoesDoTitulo = {}): Promise<TituloDaCena> {
  const { tipo, total, competencia, parcelas, aprovado } = { ...TITULO_PADRAO, ...opcoes };
  const gravado = await inserirTituloCompleto({
    organizacaoId: cena.empresa,
    pessoaId: cena.pessoaId,
    criadoPor: cena.usuarioId,
    categoriaId: cena.categoriaId,
    tipo,
    valorTotal: total,
    competencia,
    parcelas,
  });
  if (aprovado) await levarTituloA(gravado.id, 'aberto', '2026-12-05T12:00:00Z');
  return { tituloId: gravado.id, parcelas: gravado.parcelas, versao: aprovado ? 2 : 1 };
}

/** Duas parcelas de R$ 1.000,00, a primeira cancelada como a edição faz. */
export async function comParcelaCancelada(cena: CenaDePagamento): Promise<TituloDaCena> {
  const parcelas = [PARCELA_T, PARCELA_T];
  const titulo = await novoTitulo(cena, { total: '2000.00', parcelas, aprovado: false });
  await dono.query(
    `with p as (update parcelas set status = 'cancelada' where id = $1),
          r as (update titulo_rateios set valor = 1000 where titulo_id = $2)
     update titulos set valor_total = 1000 where id = $2`,
    [titulo.parcelas[0], titulo.tituloId],
  );
  return titulo;
}

export interface OpcoesDoPedido {
  readonly chave?: string;
  readonly sessao?: SessaoWeb;
}

/** Sem o que vier em `corpo`: a 1ª parcela, a conta da cena, a versão do título e o vencimento. */
export async function pagar(
  cena: CenaDePagamento,
  alvo: { readonly titulo: TituloDaCena; readonly corpo: object },
  opcoes: OpcoesDoPedido = {},
): Promise<Response> {
  const { titulo, corpo } = alvo;
  const sessao = opcoes.sessao ?? cena.sessao;
  return request(cena.app)
    .post(`${ROTA}/${titulo.tituloId}/baixas`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf)
    .set('Idempotency-Key', opcoes.chave ?? novaChave('baixas'))
    .send({
      versao: titulo.versao,
      parcelaId: titulo.parcelas[0],
      contaId: cena.contaId,
      dataEfetiva: '2026-12-01',
      ...corpo,
    });
}

const Registrada = z.object({ dados: BaixaRegistradaSchema.strict() }).strict();
export type Registrada = z.infer<typeof BaixaRegistradaSchema>;

/** O corpo do 201, sem campo a mais. */
export function registradaDe(resposta: Response): Registrada {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return Registrada.parse(resposta.body).dados;
}

export async function pagarOk(
  cena: CenaDePagamento,
  titulo: TituloDaCena,
  corpo: object,
): Promise<Registrada> {
  return registradaDe(await pagar(cena, { titulo, corpo }));
}

/** O mesmo título na versão que a baixa devolveu. */
export const depoisDe = (titulo: TituloDaCena, { titulo: { versao } }: Registrada): TituloDaCena => ({
  ...titulo,
  versao,
});

/** Tudo que uma baixa pode mudar na empresa: título, parcelas, contas, livro, anexos, auditoria e outbox. */
export async function gravadoNa(cena: CenaDePagamento): Promise<unknown> {
  const { rows } = await dono.query<{ gravado: unknown }>(
    `select jsonb_build_object(
       'titulos', (select jsonb_agg(to_jsonb(t) order by t.id) from titulos t where t.organizacao_id = $1),
       'parcelas', (select jsonb_agg(to_jsonb(p) order by p.id) from parcelas p where p.organizacao_id = $1),
       'contas', (select jsonb_agg(to_jsonb(c) order by c.id) from contas_financeiras c
                   where c.organizacao_id = $1),
       'livro', (select count(*) from movimentacoes where organizacao_id = $1),
       'alocacoes', (select count(*) from movimentacao_alocacoes where organizacao_id = $1),
       'classificacoes', (select count(*) from movimentacao_classificacoes where organizacao_id = $1),
       'anexos', (select jsonb_agg(to_jsonb(a) order by a.id) from titulo_anexos a
                   where a.organizacao_id = $1),
       'auditorias', (select count(*) from auditoria_logs where organizacao_id = $1),
       'eventos', (select count(*) from eventos_outbox where organizacao_id = $1)) as gravado`,
    [cena.empresa],
  );
  return rows[0]?.gravado;
}

export interface RecusaDaBaixa {
  readonly status: number;
  readonly codigo: string;
  readonly detalhes: unknown;
}

/** Baixa recusada: devolve o erro e prova que nada mudou na empresa. */
export async function recusada(
  cena: CenaDePagamento,
  alvo: { readonly titulo: TituloDaCena; readonly corpo: object },
  opcoes: OpcoesDoPedido = {},
): Promise<RecusaDaBaixa> {
  const antes = await gravadoNa(cena);
  const resposta = await pagar(cena, alvo, opcoes);
  expect(resposta.status, JSON.stringify(resposta.body)).toBeGreaterThanOrEqual(400);
  expect(await gravadoNa(cena)).toEqual(antes);
  const { codigo, detalhes } = erroDe(resposta);
  return { status: resposta.status, codigo, detalhes };
}

/** A função da categoria de cada classificação da movimentação → valor. */
export async function classificacoesDe(movimentacaoId: string): Promise<Record<string, string>> {
  const { rows } = await dono.query<{ funcao: string; valor: string }>(
    `select g.funcao, c.valor::text as valor from movimentacao_classificacoes c
       join categorias g on g.id = c.categoria_id
      where c.movimentacao_id = $1 and c.centro_custo_id is null`,
    [movimentacaoId],
  );
  return Object.fromEntries(rows.map(({ funcao, valor }) => [funcao, valor]));
}

/** A chave da requisição venceu (48 h); a do livro não vence. */
export async function vencerReserva(chave: string): Promise<void> {
  const { rowCount } = await dono.query(
    `update idempotencia set expira_em = now() - interval '1 minute' where chave = $1`,
    [chave],
  );
  expect(rowCount).toBe(1);
}

export async function movimentacoesNa(empresa: string): Promise<number> {
  const { rows } = await dono.query<{ total: number }>(
    'select count(*)::int as total from movimentacoes where organizacao_id = $1',
    [empresa],
  );
  return rows[0]?.total ?? 0;
}
