import express, { Router, type RequestHandler } from 'express';
import type { ArmazemDeIdempotencia } from '../../infra/idempotencia/armazem-de-idempotencia.js';
import { RastreadorEmMemoria } from '../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { ErroRegra } from '../../shared/errors/index.js';
import { tratarErros } from '../erros.js';
import { idempotencia } from '../idempotencia.js';
import { requestId } from '../request-id.js';

/** Cabeçalhos só do teste: simulam a autenticação (S1), que preenche `req.solicitante`. */
export const USUARIO = 'x-teste-usuario';
export const EMPRESA = 'x-teste-empresa';

const autenticacaoDeTeste: RequestHandler = (req, _res, next) => {
  const usuarioId = req.header(USUARIO);
  if (usuarioId !== undefined) req.solicitante = { usuarioId, organizacaoId: req.header(EMPRESA) ?? null };
  next();
};

export interface AppDeIdempotencia {
  readonly app: express.Express;
  /** Quantas vezes cada rota executou de verdade (a repetição não executa). */
  readonly execucoes: Record<string, number>;
  /** Solta a rota `/lenta` que estiver esperando. */
  readonly liberarLenta: () => void;
  readonly rastreador: RastreadorEmMemoria;
}

/**
 * Rotas em `/api/v1/*` atrás do `idempotencia(armazem)`: 201 com o número da execução, 422 de
 * regra, 500 respondido, 500 lançado e uma rota que só termina quando o teste liberar; e
 * `/api/v1/identidade/senha`, com `exigeEmpresa: false`.
 */
export function montarAppDeIdempotencia(armazem: ArmazemDeIdempotencia): AppDeIdempotencia {
  const execucoes: Record<string, number> = {};
  const contar = (rota: string): number => {
    execucoes[rota] = (execucoes[rota] ?? 0) + 1;
    return execucoes[rota];
  };
  let liberar = (): void => undefined;
  const rotas = Router()
    .use(idempotencia(armazem))
    .post('/titulos', (_req, res) => {
      res.status(201).json({ dados: { execucao: contar('titulos') } });
    })
    .post('/outra', (_req, res) => {
      res.status(201).json({ dados: { execucao: contar('outra') } });
    })
    .post('/regra', () => {
      contar('regra');
      throw new ErroRegra('saldo_insuficiente');
    })
    .post('/falha', (_req, res) => {
      res.status(500).json({ erro: { codigo: 'falhou', execucao: contar('falha') } });
    })
    .post('/quebra', () => {
      contar('quebra');
      throw new Error('quebrou');
    })
    .post('/lenta', async (_req, res) => {
      contar('lenta');
      await new Promise<void>((resolve) => {
        liberar = resolve;
      });
      res.status(201).json({ dados: { lenta: true } });
    });
  const identidade = Router()
    .use(idempotencia(armazem, { exigeEmpresa: false }))
    .post('/senha', (_req, res) => {
      res.status(200).json({ dados: { execucao: contar('senha') } });
    });
  const rastreador = new RastreadorEmMemoria();
  const app = express()
    .use(requestId())
    .use(express.json())
    .use(autenticacaoDeTeste)
    .use('/api/v1/identidade', identidade)
    .use('/api/v1', rotas)
    .use(tratarErros(rastreador));
  const liberarLenta = (): void => {
    liberar();
  };
  return { app, execucoes, liberarLenta, rastreador };
}
