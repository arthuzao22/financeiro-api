import type { Request, Response } from 'express';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';

/** O que o health check precisa saber do banco. A classe Banco implementa (S0.4); até lá, a ConexaoPostgres. */
export interface VerificadorDeConexao {
  verificarConexao(): Promise<boolean>;
}

/** O que o health check precisa saber do Valkey. A classe ConexaoRedis (S0.9) implementa. */
export interface VerificadorDeProntidao {
  pronto(): boolean;
}

/**
 * Health check usado pelo provedor de hospedagem. Só o banco derruba o status HTTP: com o Valkey
 * fora a API funciona degradada (rate limit e tempo real em memória), e um 5xx faria o provedor
 * reiniciar a API em loop. `redis: null` quando não há REDIS_URL configurada.
 */
export class SaudeController {
  constructor(
    private readonly banco: VerificadorDeConexao,
    private readonly versao: string,
    private readonly redis: VerificadorDeProntidao | null = null,
  ) {}

  verificar = async (_req: Request, res: Response): Promise<void> => {
    const bancoOk = await this.banco.verificarConexao();
    const status = bancoOk ? StatusHttp.OK : StatusHttp.ERRO_INTERNO;
    const redis = this.redis === null ? null : this.redis.pronto();
    res
      .status(status)
      .json(
        Resposta.ok({ status: bancoOk ? 'ok' : 'degradado', banco: bancoOk, redis, versao: this.versao }),
      );
  };
}
