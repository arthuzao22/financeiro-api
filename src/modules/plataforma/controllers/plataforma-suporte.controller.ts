import type { Request } from 'express';
import { adminDa } from '../../../shared/http/contexto-de-acesso.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { PedidoDeSuporte, SuporteService } from '../services/suporte.service.js';
import type { EntradaConsultaDeSuporte } from '../validators/consulta-de-suporte.validator.js';
import type { EmpresaDoSuporteValidator } from '../validators/empresa-do-suporte.validator.js';

/**
 * /plataforma/suporte/:organizacaoId (S2.9, D42): leitura por POST (motivo no corpo, CSRF), com
 * auditoria. O corpo chega validado pelo `comCorpo` da rota.
 */
export class PlataformaSuporteController {
  constructor(
    private readonly suporte: SuporteService,
    private readonly empresa: EmpresaDoSuporteValidator,
  ) {}

  equipe: AcaoComCorpo<EntradaConsultaDeSuporte> = async (entrada, req, res) => {
    const pagina = await this.suporte.equipe(this.pedido(req, entrada));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  arquivos: AcaoComCorpo<EntradaConsultaDeSuporte> = async (entrada, req, res) => {
    const pagina = await this.suporte.arquivos(this.pedido(req, entrada));
    res.status(StatusHttp.OK).json(Resposta.lista(pagina.itens, pagina.proximoCursor));
  };

  private pedido(req: Request, entrada: EntradaConsultaDeSuporte): PedidoDeSuporte {
    const { organizacaoId } = this.empresa.validar(req.params);
    return { admin: adminDa(req), organizacaoId, entrada, origem: origemDa(req) };
  }
}
