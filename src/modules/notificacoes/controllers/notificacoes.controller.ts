import type { Request, Response } from 'express';
import { Resposta } from '../../../shared/http/resposta.js';
import { solicitanteDa } from '../../../shared/http/solicitante.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { EscopoDoUsuario } from '../repositories/notificacoes.repository.js';
import type { NotificacoesService } from '../services/notificacoes.service.js';
import type { IdDaNotificacaoValidator } from '../validators/id-da-notificacao.validator.js';
import type { ListarNotificacoesValidator } from '../validators/listar-notificacoes.validator.js';
import type { EntradaMarcarTodas } from '../validators/marcar-todas.validator.js';

/** Validadores da URL (o corpo passa por `comCorpo` na rota). */
export interface ValidadoresDeNotificacoes {
  readonly id: IdDaNotificacaoValidator;
  readonly listar: ListarNotificacoesValidator;
}

/**
 * /notificacoes: as do próprio usuário da sessão (sem empresa ativa, só as sem empresa). O recorte
 * vem sempre da sessão, nunca da requisição. Responde sempre com `res.json` (idempotência).
 */
export class NotificacoesController {
  constructor(
    private readonly notificacoes: NotificacoesService,
    private readonly validadores: ValidadoresDeNotificacoes,
  ) {}

  listar = async (req: Request, res: Response): Promise<void> => {
    const entrada = this.validadores.listar.validar(req.query);
    const pagina = await this.notificacoes.listar(escopoDa(req), entrada);
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  contar = async (req: Request, res: Response): Promise<void> => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.notificacoes.contar(escopoDa(req))));
  };

  marcarLida = async (req: Request, res: Response): Promise<void> => {
    const { id } = this.validadores.id.validar(req.params);
    res.status(StatusHttp.OK).json(Resposta.ok(await this.notificacoes.marcarLida(escopoDa(req), id)));
  };

  marcarTodas: AcaoComCorpo<EntradaMarcarTodas> = async (entrada, req, res) => {
    res.status(StatusHttp.OK).json(Resposta.ok(await this.notificacoes.marcarTodas(escopoDa(req), entrada)));
  };
}

function escopoDa(req: Request): EscopoDoUsuario {
  const { usuarioId, organizacaoId } = solicitanteDa(req);
  return { usuarioId, organizacaoId };
}
