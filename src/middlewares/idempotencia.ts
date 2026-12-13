import { createHash } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import type {
  ArmazemDeIdempotencia,
  PedidoIdempotente,
} from '../infra/idempotencia/armazem-de-idempotencia.js';
import { ErroConflito, ErroPermissao, ErroValidacao } from '../shared/errors/index.js';
import { solicitanteDa } from '../shared/http/solicitante.js';
import { registrarPapel } from './permissao-da-rota.js';

const HEADER_CHAVE = 'idempotency-key';
const HEADER_REPETIDA = 'idempotent-replayed';
const FORMATO_CHAVE = /^[\w-]{8,100}$/;
/** Sem empresa ativa (rotas de identidade, com `exigeEmpresa: false`). */
const SEM_EMPRESA = '-';

export interface OpcoesDeIdempotencia {
  /**
   * Padrão `true`: a rota é de uma empresa e, sem empresa ativa, responde 403
   * `sem_organizacao_ativa`. `false` só nas rotas de identidade (a chave vale para o usuário).
   */
  readonly exigeEmpresa?: boolean;
}

/** Objetos com as chaves em ordem, em todos os níveis: `{b,a}` e `{a,b}` dão o mesmo hash. */
function comChavesOrdenadas(_chave: string, valor: unknown): unknown {
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return valor;
  const pares = Object.entries(valor).sort(([a], [b]) => Number(a > b) - Number(a < b));
  return Object.fromEntries(pares);
}

function hashDoCorpo(corpo: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(corpo ?? {}, comChavesOrdenadas))
    .digest('hex');
}

function pedidoDa(req: Request, exigeEmpresa: boolean): PedidoIdempotente {
  const { usuarioId, organizacaoId } = solicitanteDa(req);
  if (exigeEmpresa && organizacaoId === null) throw new ErroPermissao('sem_organizacao_ativa');
  const chave = req.header(HEADER_CHAVE) ?? '';
  if (!FORMATO_CHAVE.test(chave)) throw new ErroValidacao('idempotency_key_obrigatoria');
  const metodoRota = `${req.method} ${req.originalUrl} org=${organizacaoId ?? SEM_EMPRESA}`;
  return { usuarioId, chave, metodoRota, hashCorpo: hashDoCorpo(req.body) };
}

/**
 * A resposta só sai depois de gravada: um retry imediato já encontra o resultado. Só `res.json`
 * conclui a reserva: toda rota idempotente responde com JSON (`Resposta`); `res.send`/`res.end`
 * direto deixariam a chave em andamento até vencer.
 */
function gravarAntesDeResponder(
  res: Response,
  armazem: ArmazemDeIdempotencia,
  pedido: PedidoIdempotente,
): void {
  const enviar = res.json.bind(res);
  res.json = (corpo: unknown) => {
    const responder = (): void => {
      enviar(corpo);
    };
    armazem.concluir(pedido, { statusHttp: res.statusCode, resposta: corpo }).then(responder, responder);
    return res;
  };
}

/**
 * Toda mutação (`idempotente: true` no contrato) exige o header `Idempotency-Key`. A mesma chave
 * com o mesmo corpo, na mesma URL e empresa, devolve a resposta guardada (header
 * `idempotent-replayed: true`); com outro corpo, URL ou empresa, 409 `idempotencia_conflito`;
 * a primeira ainda em curso, 409 `requisicao_em_andamento`. Validade: 48 h.
 *
 * Vem depois da autenticação (S1), que preenche `req.solicitante`; sem ele, 401 (como no ZGo).
 */
export function idempotencia(
  armazem: ArmazemDeIdempotencia,
  opcoes: OpcoesDeIdempotencia = {},
): RequestHandler {
  const exigeEmpresa = opcoes.exigeEmpresa ?? true;
  // Nome fixo: o teste do catálogo de rotas reconhece o middleware na pilha do Express.
  const exigirIdempotencia: RequestHandler = async (req, res, next) => {
    const pedido = pedidoDa(req, exigeEmpresa);
    const reserva = await armazem.reservar(pedido);
    if (reserva.tipo === 'conflito') throw new ErroConflito('idempotencia_conflito');
    if (reserva.tipo === 'em_andamento') throw new ErroConflito('requisicao_em_andamento');
    if (reserva.tipo === 'repetida') {
      res.setHeader(HEADER_REPETIDA, 'true').status(reserva.statusHttp).json(reserva.resposta);
      return;
    }
    gravarAntesDeResponder(res, armazem, pedido);
    next();
  };
  return registrarPapel(exigirIdempotencia, 'idempotencia');
}
