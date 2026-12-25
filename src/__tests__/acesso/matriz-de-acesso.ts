import type { Express } from 'express';
import request from 'supertest';
import { z } from 'zod';
import {
  ehPermissaoDaEmpresa,
  PAPEIS,
  PERMISSOES_POR_PAPEL,
  type Papel,
  type PermissaoDaEmpresa,
} from '../../domain/permissoes/catalogo.js';
import { novoUuidV7 } from '../../infra/ids/uuid-v7.js';
import { contratoEmTexto } from '../../openapi/contrato.js';

/**
 * S1.9 · matriz de acesso dirigida pelo contrato (docs/04 P07). As rotas vêm do contrato gerado
 * pelos `RotaDocumentada` (`contratoEmTexto`, o mesmo texto de `contrato/openapi.json`): rota nova
 * entra sozinha nas suítes de 401, 403 por papel e 404 entre empresas. As rotas com
 * `x-somente-admin-plataforma` (S2.3) não têm empresa: saem do 404 entre empresas e entram na
 * suíte do 403 `somente_admin_plataforma`.
 */

export const PREFIXO_API = '/api/v1';

const METODOS = ['get', 'post', 'patch', 'put', 'delete'] as const;
export type MetodoDoContrato = (typeof METODOS)[number];
const METODOS_SEGUROS: ReadonlySet<MetodoDoContrato> = new Set(['get']);

const RespostaDoContrato = z.looseObject({ 'x-codigos': z.array(z.string()).optional() });

const OperacaoDoContrato = z.looseObject({
  operationId: z.string(),
  security: z.array(z.record(z.string(), z.array(z.string()))).optional(),
  'x-permissao': z.string().optional(),
  'x-modulo': z.string().optional(),
  'x-idempotente': z.boolean().optional(),
  'x-sem-idempotencia': z.string().optional(),
  'x-somente-admin-plataforma': z.boolean().optional(),
  responses: z.record(z.string(), RespostaDoContrato),
});

const Contrato = z.looseObject({
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
});

export interface RotaDoContrato {
  /** `MÉTODO /caminho` no formato do contrato (ex.: `POST /equipe/{id}/suspender`). */
  readonly nome: string;
  readonly operacao: string;
  readonly metodo: MetodoDoContrato;
  /** Relativo a /api/v1, com `{param}` (formato OpenAPI). */
  readonly caminho: string;
  /** Tem `security` (cookie de sessão); pública não tem. */
  readonly autenticada: boolean;
  /** `x-somente-admin-plataforma`: só o admin da plataforma (rotas /plataforma, S2.3). */
  readonly somenteAdminPlataforma: boolean;
  /** `x-permissao`, como texto (pode ser de grupo). */
  readonly permissao: string | null;
  /** `x-modulo`, como texto. */
  readonly modulo: string | null;
  readonly idempotente: boolean;
  readonly escrita: boolean;
  /** Nomes dos `{param}` do caminho, na ordem. */
  readonly parametrosDeCaminho: readonly string[];
  /** `x-codigos` de cada status de erro. */
  readonly codigos: Readonly<Record<string, readonly string[]>>;
}

function ehMetodo(valor: string): valor is MetodoDoContrato {
  return METODOS.some((metodo) => metodo === valor);
}

function parametrosDe(caminho: string): string[] {
  return [...caminho.matchAll(/\{([^}]+)\}/g)].map((achado) => achado[1] ?? '');
}

function codigosDe(operacao: z.infer<typeof OperacaoDoContrato>): Record<string, readonly string[]> {
  return Object.fromEntries(
    Object.entries(operacao.responses).map(([status, resposta]) => [status, resposta['x-codigos'] ?? []]),
  );
}

function rotaDe(caminho: string, metodo: MetodoDoContrato, bruta: unknown): RotaDoContrato {
  const operacao = OperacaoDoContrato.parse(bruta);
  return {
    nome: `${metodo.toUpperCase()} ${caminho}`,
    operacao: operacao.operationId,
    metodo,
    caminho,
    autenticada: (operacao.security ?? []).length > 0,
    somenteAdminPlataforma: operacao['x-somente-admin-plataforma'] === true,
    permissao: operacao['x-permissao'] ?? null,
    modulo: operacao['x-modulo'] ?? null,
    idempotente: operacao['x-idempotente'] === true,
    escrita: !METODOS_SEGUROS.has(metodo),
    parametrosDeCaminho: parametrosDe(caminho),
    codigos: codigosDe(operacao),
  };
}

/** Todas as operações do contrato, na ordem em que aparecem. */
export function rotasDoContrato(): readonly RotaDoContrato[] {
  const contrato = Contrato.parse(JSON.parse(contratoEmTexto()));
  return Object.entries(contrato.paths).flatMap(([caminho, operacoes]) =>
    Object.entries(operacoes).flatMap(([chave, bruta]) =>
      ehMetodo(chave) ? [rotaDe(caminho, chave, bruta)] : [],
    ),
  );
}

/** Papéis da empresa que têm a permissão de partida, pelo catálogo (`PERMISSOES_POR_PAPEL`). */
export function papeisCom(permissao: PermissaoDaEmpresa): readonly Papel[] {
  return PAPEIS.filter((papel) => PERMISSOES_POR_PAPEL[papel].includes(permissao));
}

export interface CasoDePapel {
  readonly rota: RotaDoContrato;
  readonly nome: string;
  readonly papel: Papel;
  readonly permissao: PermissaoDaEmpresa;
  /** O catálogo dá a permissão ao papel (sem extras nem negadas). */
  readonly permitido: boolean;
}

/** A permissão de empresa da rota; permissão de grupo ainda não tem matriz (falha avisando). */
export function permissaoDaEmpresaDe(rota: RotaDoContrato): PermissaoDaEmpresa {
  const permissao = rota.permissao ?? '';
  if (!ehPermissaoDaEmpresa(permissao)) {
    throw new Error(
      `${rota.nome}: x-permissao '${permissao}' não é de empresa. A matriz por papel do grupo ` +
        '(contextoGrupo, gestor_grupo) ainda não existe: estenda src/__tests__/acesso/matriz-de-acesso.ts',
    );
  }
  return permissao;
}

/** Rota × papel para toda rota com `x-permissao` de empresa: 5 casos por rota. */
export function matrizDePapeis(rotas: readonly RotaDoContrato[]): readonly CasoDePapel[] {
  return rotas
    .filter((rota) => rota.permissao !== null)
    .flatMap((rota) => {
      const permissao = permissaoDaEmpresaDe(rota);
      const permitidos = papeisCom(permissao);
      return PAPEIS.map((papel) => ({
        rota,
        nome: rota.nome,
        papel,
        permissao,
        permitido: permitidos.includes(papel),
      }));
    });
}

/** Caminho real (com /api/v1) trocando cada `{param}`; o que não vier vira um UUID v7 novo. */
export function caminhoReal(rota: RotaDoContrato, parametros: Readonly<Record<string, string>> = {}): string {
  const caminho = rota.caminho.replace(/\{([^}]+)\}/g, (_trecho, nome: string) =>
    encodeURIComponent(parametros[nome] ?? novoUuidV7()),
  );
  return `${PREFIXO_API}${caminho}`;
}

export interface Credenciais {
  readonly sid?: string;
  readonly csrf?: string;
}

export interface Chamada {
  /** Parâmetros de consulta de uma leitura. */
  readonly consulta?: object;
  readonly credenciais?: Credenciais;
  readonly parametros?: Readonly<Record<string, string>>;
  /** Corpo das escritas; padrão `{}` (o mínimo: a validação vem depois do `exigir`). */
  readonly corpo?: object;
}

function requisicaoDe(app: Express, metodo: MetodoDoContrato, caminho: string): request.Test {
  const cliente = request(app);
  const porMetodo: Record<MetodoDoContrato, () => request.Test> = {
    get: () => cliente.get(caminho),
    post: () => cliente.post(caminho),
    patch: () => cliente.patch(caminho),
    put: () => cliente.put(caminho),
    delete: () => cliente.delete(caminho),
  };
  return porMetodo[metodo]();
}

function comCredenciais(teste: request.Test, credenciais: Credenciais): request.Test {
  const comCookie = credenciais.sid === undefined ? teste : teste.set('Cookie', `sid=${credenciais.sid}`);
  return credenciais.csrf === undefined ? comCookie : comCookie.set('X-CSRF-Token', credenciais.csrf);
}

/**
 * Chama a rota como o painel chamaria: cookie e CSRF (se houver), `Idempotency-Key` nova nas rotas
 * idempotentes e corpo nas escritas. Assim um 403 vem do `exigir`, não do CSRF nem da idempotência.
 */
export async function chamar(
  app: Express,
  rota: RotaDoContrato,
  chamada: Chamada = {},
): Promise<request.Response> {
  const base = comCredenciais(
    requisicaoDe(app, rota.metodo, caminhoReal(rota, chamada.parametros)),
    chamada.credenciais ?? {},
  );
  if (!rota.escrita) return base.query(chamada.consulta ?? {});
  const comChave = rota.idempotente ? base.set('Idempotency-Key', `acesso-${novoUuidV7()}`) : base;
  return comChave.send(chamada.corpo ?? {});
}

/** Chaves de topo do corpo: um erro traz só `erro` (nenhum `dados`, nenhum `meta`). */
export function chavesDoCorpo(resposta: request.Response): string[] {
  return Object.keys(z.record(z.string(), z.unknown()).parse(resposta.body));
}

/** Rotas `x-somente-admin-plataforma` (S2.3): sem empresa, permissão de empresa nem módulo. */
export function rotasDoAdmin(rotas: readonly RotaDoContrato[]): readonly RotaDoContrato[] {
  return rotas.filter((rota) => rota.somenteAdminPlataforma);
}

/**
 * Rotas com recurso de empresa no caminho (`{param}`), para o 404 entre empresas. As do admin da
 * plataforma ficam de fora: o recurso delas (ex.: plano) é da plataforma, não de uma empresa.
 */
export function rotasComRecursoDeEmpresa(rotas: readonly RotaDoContrato[]): readonly RotaDoContrato[] {
  return rotas.filter(
    (rota) => rota.autenticada && !rota.somenteAdminPlataforma && rota.parametrosDeCaminho.length > 0,
  );
}
