import type { Express } from 'express';
import type { Response } from 'supertest';
import { expect } from 'vitest';
import {
  criarMembro,
  inserirRegra,
  type NovaRegra,
  porPessoas,
  type RegraDoCenario,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { assinar, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import type { Cena } from './apoio-de-edicao.js';
import { corpoDe } from './apoio-de-titulos.js';
import { criar, referencias, type Titulo, tituloDe } from './cenario-de-titulos.js';

/**
 * Apoio da alçada na criação do título (S5.4a; RN-09, D60, D61): empresa com o módulo `aprovacoes` e
 * as regras gravadas direto; os títulos nascem sempre pela rota.
 */

export interface CenaDaAlcada extends Cena {
  readonly assinaturaId: string;
}

/** Empresa nova; com o `app` dado, várias empresas dividem um pool só. */
export async function cenaDaAlcada(app: Express = novaApp()): Promise<CenaDaAlcada> {
  const ref = await referencias(app);
  const assinaturaId = await assinar({ organizacaoId: ref.empresa }, { modulos: ['aprovacoes'] });
  return { app, ref, assinaturaId };
}

/** Regra ativa a partir de R$ 5.000,00, de um nível com um aprovador novo, mudada pelo que vier. */
export async function regraNa(
  cena: Cena,
  dados: Partial<Omit<NovaRegra, 'organizacaoId'>> = {},
): Promise<RegraDoCenario> {
  const organizacaoId = cena.ref.empresa;
  const niveis = dados.niveis ?? [porPessoas(1, 1, [await criarMembro(organizacaoId, 'aprovador')])];
  return inserirRegra({ valorMinimo: '5000.00', ...dados, organizacaoId, niveis });
}

/** Título a pagar de uma parcela; `extra` troca campos do corpo. */
export async function lancar(cena: Cena, valor: string, extra: object = {}): Promise<Response> {
  return criar(cena.app, cena.ref.sessao, { ...corpoDe(cena.ref, valor, '2027-03-10'), ...extra });
}

export async function lancarOk(cena: Cena, valor: string, extra: object = {}): Promise<Titulo> {
  const resposta = await lancar(cena, valor, extra);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  return tituloDe(resposta);
}

export interface SolicitacaoGravada {
  readonly id: string;
  readonly titulo_id: string;
  readonly numero: number;
  readonly regra_id: string | null;
  readonly regra_snapshot: Record<string, unknown> | null;
  readonly motivo: string;
  readonly nivel_atual: number | null;
  readonly status: string;
  readonly versao: number;
}

/** As solicitações da empresa, na ordem em que abriram. */
export async function solicitacoesNa(empresa: string): Promise<SolicitacaoGravada[]> {
  const { rows } = await dono.query<SolicitacaoGravada>(
    `select id, titulo_id, numero, regra_id, regra_snapshot, motivo, nivel_atual, status, versao
       from solicitacoes_aprovacao where organizacao_id = $1 order by created_at, id`,
    [empresa],
  );
  return rows;
}

/** Exige o título em aprovação por esta regra, com uma solicitação só, ou aberto sem nenhuma (`null`). */
export async function conferirAlcada(cena: Cena, t: Titulo, regra: RegraDoCenario | null): Promise<void> {
  const daqui = (await solicitacoesNa(cena.ref.empresa)).filter((s) => s.titulo_id === t.id);
  expect({ status: t.status, regra: t.aprovacao?.regra.id ?? null }).toEqual({
    status: regra === null ? 'aberto' : 'aguardando_aprovacao',
    regra: regra?.id ?? null,
  });
  expect(daqui.map((s) => [s.regra_id, s.status])).toEqual(regra === null ? [] : [[regra.id, 'pendente']]);
}
