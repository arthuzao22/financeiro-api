import type { Request, Response } from 'express';
import type { TitularDaAssinatura } from '../../../domain/assinaturas/resolvedor-de-assinatura.js';
import { adminDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { IdNaUrlValidator } from '../../plataforma/validators/id-na-url.validator.js';
import type {
  AssinaturasDaPlataformaService,
  PedidoSobreTitular,
} from '../services/assinaturas-da-plataforma.service.js';
import type { EntradaEncerrarAssinatura } from '../validators/encerrar-assinatura.validator.js';
import type { EntradaNovaAssinatura } from '../validators/nova-assinatura.validator.js';

/** As ações de um titular (empresa ou grupo). */
export interface AcoesDoTitular {
  readonly listar: (req: Request, res: Response) => Promise<void>;
  readonly criar: AcaoComCorpo<EntradaNovaAssinatura>;
  readonly encerrar: AcaoComCorpo<EntradaEncerrarAssinatura>;
}

/**
 * /plataforma/{organizacoes|grupos}/:id/assinaturas (S2.6, D39): só o admin da plataforma.
 * Responde sempre com `res.json` (idempotência).
 */
export class PlataformaAssinaturasController {
  readonly organizacoes: AcoesDoTitular;
  readonly grupos: AcoesDoTitular;

  constructor(
    private readonly assinaturas: AssinaturasDaPlataformaService,
    private readonly id: IdNaUrlValidator,
  ) {
    this.organizacoes = this.acoes('empresa');
    this.grupos = this.acoes('grupo');
  }

  private acoes(tipo: TitularDaAssinatura): AcoesDoTitular {
    return {
      listar: async (req, res) => {
        const { id } = this.id.validar(req.params);
        const dados = await this.assinaturas.listar(adminDa(req), { tipo, id });
        res.status(StatusHttp.OK).json(Resposta.ok(dados));
      },
      criar: async (entrada, req, res) => {
        const assinatura = await this.assinaturas.criar(this.pedido(req, tipo, entrada));
        res.status(StatusHttp.OK).json(Resposta.ok(assinatura));
      },
      encerrar: async (entrada, req, res) => {
        const assinatura = await this.assinaturas.encerrar(this.pedido(req, tipo, entrada));
        res.status(StatusHttp.OK).json(Resposta.ok(assinatura));
      },
    };
  }

  private pedido<E>(req: Request, tipo: TitularDaAssinatura, entrada: E): PedidoSobreTitular<E> {
    const { id } = this.id.validar(req.params);
    return { admin: adminDa(req), titular: { tipo, id }, entrada, origem: origemDa(req) };
  }
}
