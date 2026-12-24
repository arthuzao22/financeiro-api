import request, { type Response } from 'supertest';
import { expect } from 'vitest';
import type { Modulo } from '../../../domain/permissoes/modulos.js';
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { PLATAFORMA, postar } from '../../assinaturas/__tests__/cenario-de-assinaturas.js';
import {
  criarPlano,
  erroDe,
  lerMe,
  MeResposta,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { criarAdmin, entrarComoAdmin } from '../../plataforma/__tests__/cenario-de-plataforma.js';
import {
  cenaDaAlcada,
  type CenaDaAlcada,
  lancarOk,
  regraNa,
} from '../../titulos/__tests__/apoio-de-alcada.js';
import type { Cena } from '../../titulos/__tests__/apoio-de-edicao.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';

/**
 * Apoio de desligar o módulo `aprovacoes` (S5.4c; D64 a, e, f), pelas rotas da plataforma. As empresas
 * têm uma regra a partir de R$ 5.000,00; os títulos nascem pela rota.
 */

/** Um módulo qualquer, para o plano que não tem `aprovacoes`. */
export const OUTRO: Modulo = 'cobranca';

export interface CenaDaRetirada extends CenaDaAlcada {
  readonly empresa: string;
  readonly admin: SessaoWeb;
  readonly adminId: string;
  /** Plano sem `aprovacoes`. */
  readonly planoSem: string;
}

/** Empresa com o módulo e a regra, sem título, e um admin da plataforma logado. */
export async function cenaDaRetirada(): Promise<CenaDaRetirada> {
  const cena = await empresaComRegra();
  const { id: adminId, email } = await criarAdmin();
  return {
    ...cena,
    empresa: cena.ref.empresa,
    adminId,
    admin: await entrarComoAdmin(cena.app, email),
    planoSem: await criarPlano([OUTRO]),
  };
}

export async function empresaComRegra(): Promise<CenaDaAlcada> {
  const cena = await cenaDaAlcada();
  await regraNa(cena);
  return cena;
}

/** Título de R$ 9.000,00 aguardando aprovação. */
export async function pendente(cena: Cena, valor = '9000.00'): Promise<Titulo> {
  const t = await lancarOk(cena, valor);
  expect(t.status).toBe('aguardando_aprovacao');
  return t;
}

export async function assinarPelaRota(
  c: CenaDaRetirada,
  titular: `/${'organizacoes' | 'grupos'}/${string}`,
  corpo: object,
): Promise<Response> {
  return postar(c.app, c.admin, { caminho: `${titular}/assinaturas`, corpo });
}

/** Assinatura nova da empresa, valendo hoje, sem o módulo. */
export const desligar = async (c: CenaDaRetirada, empresa = c.empresa): Promise<Response> =>
  assinarPelaRota(c, `/organizacoes/${empresa}`, { planoId: c.planoSem });

export async function incluirNoGrupo(
  c: CenaDaRetirada,
  grupoId: string,
  organizacaoId = c.empresa,
): Promise<Response> {
  return postar(c.app, c.admin, { caminho: `/grupos/${grupoId}/empresas`, corpo: { organizacaoId } });
}

const comAdmin = (c: CenaDaRetirada, teste: request.Test): request.Test =>
  teste
    .set('Cookie', `sid=${c.admin.sid}`)
    .set('X-CSRF-Token', c.admin.csrf)
    .set('Idempotency-Key', `chave-${novoUuidV7()}`);

export async function retirarDoGrupo(c: CenaDaRetirada, grupoId: string): Promise<Response> {
  return comAdmin(c, request(c.app).delete(`${PLATAFORMA}/grupos/${grupoId}/empresas/${c.empresa}`));
}

export async function editarPlano(c: CenaDaRetirada, planoId: string, corpo: object): Promise<Response> {
  return comAdmin(c, request(c.app).patch(`${PLATAFORMA}/planos/${planoId}`)).send(corpo);
}

/** Exige o 200 e devolve a resposta. */
export async function ok(pedido: Promise<Response>): Promise<Response> {
  const resposta = await pedido;
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  return resposta;
}

/** Tudo o que uma ação da plataforma pode mudar nas empresas, grupos e planos dados, e a auditoria dela. */
async function retratoDe(c: CenaDaRetirada, ids: readonly string[]): Promise<unknown> {
  const { rows } = await dono.query<{ retrato: unknown }>(
    `select jsonb_build_object(
       'empresas', (select jsonb_agg(to_jsonb(o) order by o.id) from organizacoes o
                     where o.id = any($1::uuid[]) or o.grupo_id = any($1::uuid[])),
       'assinaturas', (select jsonb_agg(to_jsonb(a) order by a.id) from assinaturas_plataforma a
                        where a.organizacao_id = any($1::uuid[]) or a.grupo_id = any($1::uuid[])),
       'planos', (select jsonb_agg(to_jsonb(p) order by p.id) from planos p where p.id = any($1::uuid[])),
       'modulos', (select jsonb_agg(to_jsonb(m) order by m.plano_id, m.modulo) from plano_modulos m
                    where m.plano_id = any($1::uuid[])),
       'titulos', (select jsonb_agg(to_jsonb(t) order by t.id) from titulos t
                    where t.organizacao_id = any($1::uuid[])),
       'auditorias', (select count(*) from auditoria_logs l
                       where l.acao like 'plataforma.%'
                         and (l.usuario_id = $2 or l.organizacao_id = any($1::uuid[]))),
       'eventos', (select count(*) from eventos_outbox e where e.agregado_id = any($1::uuid[]))
     ) as retrato`,
    [ids, c.adminId],
  );
  return rows[0]?.retrato;
}

export interface EmpresaNosDetalhes {
  readonly organizacaoId: string;
  readonly titulos: number;
  /** Pedidos de excesso pendentes; ausente = nenhum. */
  readonly excessos?: number;
}

/**
 * A ação é recusada com 409 `titulos_aguardando_aprovacao` pelas empresas dadas (sem corte), e nada
 * das empresas, grupos e planos em `ids` muda nem é auditado.
 */
export async function recusadaPorPendentes(
  c: CenaDaRetirada,
  acao: () => Promise<Response>,
  { ids = [], empresas }: { readonly ids?: readonly string[]; readonly empresas: EmpresaNosDetalhes[] },
): Promise<void> {
  const alvo = [c.empresa, c.planoSem, ...empresas.map((e) => e.organizacaoId), ...ids];
  const antes = await retratoDe(c, alvo);
  const resposta = await acao();
  conferirRecusa(resposta, empresas);
  expect(await retratoDe(c, alvo)).toEqual(antes);
}

export function conferirRecusa(resposta: Response, empresas: readonly EmpresaNosDetalhes[]): void {
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(409);
  const { codigo, detalhes } = erroDe(resposta);
  expect({ codigo, detalhes }).toEqual({
    codigo: 'titulos_aguardando_aprovacao',
    detalhes: {
      titulos: empresas.reduce((soma, e) => soma + e.titulos, 0),
      excessos: empresas.reduce((soma, e) => soma + (e.excessos ?? 0), 0),
      quantidadeDeEmpresas: empresas.length,
      empresas: empresas.map((e) => ({ excessos: 0, ...e })),
      haMais: false,
    },
  });
}

export interface AcessoDeAprovacoes {
  /** `aprovacoes` está em `modulos` de /auth/me. */
  readonly modulo: boolean;
  readonly permissoes: readonly string[];
  /** GET /aprovacoes/regras (`exigirModulo`): status e código do erro. */
  readonly regras: readonly [number, string | null];
}

/** O que o administrador da empresa enxerga do módulo agora, pelas três portas. */
export async function acessoDe(cena: Cena): Promise<AcessoDeAprovacoes> {
  const { sid } = cena.ref.sessao;
  const ativa = MeResposta.parse((await lerMe(cena.app, sid)).body).dados.organizacaoAtiva;
  const regras = await request(cena.app).get('/api/v1/aprovacoes/regras').set('Cookie', `sid=${sid}`);
  return {
    modulo: ativa?.modulos.includes('aprovacoes') ?? false,
    permissoes: (ativa?.permissoes ?? []).filter((p) =>
      ['aprovacoes.configurar', 'titulos.aprovar'].includes(p),
    ),
    regras: [regras.status, regras.status === 200 ? null : erroDe(regras).codigo],
  };
}

export const COM_ACESSO: AcessoDeAprovacoes = {
  modulo: true,
  permissoes: ['aprovacoes.configurar', 'titulos.aprovar'],
  regras: [200, null],
};
export const SEM_ACESSO: AcessoDeAprovacoes = {
  modulo: false,
  permissoes: [],
  regras: [403, 'modulo_inativo'],
};
