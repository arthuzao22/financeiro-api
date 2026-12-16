import { StatusHttp } from '../../../shared/http/status-http.js';

const {
  REQUISICAO_INVALIDA,
  NAO_AUTENTICADO,
  PROIBIDO,
  NAO_ENCONTRADO,
  CONFLITO,
  REGRA_VIOLADA,
  LIMITE_EXCEDIDO,
} = StatusHttp;

/** Tag, permissões e regras comuns às rotas do plano de contas da empresa (S3.5). */
export const TAG_DO_PLANO = 'Cadastros: plano de contas';
export const VER = 'cadastros.ver';
export const GERENCIAR = 'cadastros.gerenciar';

/** 401 de toda rota com sessão: sem cookie, ou sessão revogada, vencida, ociosa ou sem vínculo ativo. */
const SEM_SESSAO = ['nao_autenticado', 'sessao_invalida'];
const LIMITE = ['limite_excedido'];
const IDEMPOTENCIA = ['idempotencia_conflito', 'requisicao_em_andamento'];

/** Os próprios de cada escrita: conflitos (409) e regras (422); 404 só nas rotas com `:id`. */
export interface ErrosProprios {
  readonly comId: boolean;
  readonly conflitos: readonly string[];
  readonly regras: readonly string[];
}

export const ERROS_DA_LEITURA = [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO, LIMITE_EXCEDIDO];

export const CODIGOS_DA_LEITURA: Readonly<Partial<Record<number, readonly string[]>>> = {
  [REQUISICAO_INVALIDA]: ['validacao'],
  [NAO_AUTENTICADO]: SEM_SESSAO,
  [LIMITE_EXCEDIDO]: LIMITE,
};

/** Status de uma escrita do plano. */
export function errosDaEscrita(proprios: ErrosProprios): number[] {
  const status: number[] = [REQUISICAO_INVALIDA, NAO_AUTENTICADO, PROIBIDO];
  if (proprios.comId) status.push(NAO_ENCONTRADO);
  status.push(CONFLITO);
  if (proprios.regras.length > 0) status.push(REGRA_VIOLADA);
  return [...status, LIMITE_EXCEDIDO];
}

/** Códigos de cada status de uma escrita do plano. */
export function codigosDaEscrita(
  proprios: ErrosProprios,
): Readonly<Partial<Record<number, readonly string[]>>> {
  return {
    [REQUISICAO_INVALIDA]: ['validacao', 'idempotency_key_obrigatoria'],
    [NAO_AUTENTICADO]: SEM_SESSAO,
    [PROIBIDO]: ['csrf_invalido'],
    ...(proprios.comId ? { [NAO_ENCONTRADO]: ['nao_encontrado'] } : {}),
    [CONFLITO]: [...proprios.conflitos, ...IDEMPOTENCIA],
    ...(proprios.regras.length > 0 ? { [REGRA_VIOLADA]: proprios.regras } : {}),
    [LIMITE_EXCEDIDO]: LIMITE,
  };
}
