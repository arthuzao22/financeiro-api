import { sessaoDa } from '../../../middlewares/autenticar.js';
import { origemDa } from '../../../shared/http/origem.js';
import { Resposta } from '../../../shared/http/resposta.js';
import { StatusHttp } from '../../../shared/http/status-http.js';
import type { AcaoComCorpo } from '../../../shared/validators/com-corpo.js';
import type { SenhaService } from '../services/senha.service.js';
import type { EntradaAceitarConviteLogado } from '../validators/aceitar-convite-logado.validator.js';
import type { EntradaAceitarConvite } from '../validators/aceitar-convite.validator.js';
import type { EntradaEsqueciSenha } from '../validators/esqueci-senha.validator.js';
import type { EntradaRedefinirSenha } from '../validators/redefinir-senha.validator.js';

/**
 * Esqueci a senha, redefinir e aceitar convite. Nenhuma abre sessão nem mexe em cookie: depois de
 * redefinir ou de aceitar o convite de conta nova, o painel leva a pessoa ao login.
 */
export class SenhaController {
  constructor(private readonly senhas: SenhaService) {}

  esqueci: AcaoComCorpo<EntradaEsqueciSenha> = async (corpo, _req, res) => {
    await this.senhas.solicitarRedefinicao(corpo.email);
    res.status(StatusHttp.OK).json(Resposta.ok({ solicitado: true }));
  };

  redefinir: AcaoComCorpo<EntradaRedefinirSenha> = async (corpo, req, res) => {
    await this.senhas.redefinir(corpo, origemDa(req));
    res.status(StatusHttp.OK).json(Resposta.ok({ senhaAlterada: true }));
  };

  aceitarConvite: AcaoComCorpo<EntradaAceitarConvite> = async (corpo, req, res) => {
    const aceito = await this.senhas.aceitarConvite(corpo, origemDa(req));
    res.status(StatusHttp.OK).json(Resposta.ok({ conviteAceito: true, ...aceito }));
  };

  aceitarConviteLogado: AcaoComCorpo<EntradaAceitarConviteLogado> = async (corpo, req, res) => {
    const aceito = await this.senhas.aceitarConviteLogado(corpo.token, sessaoDa(req), origemDa(req));
    res.status(StatusHttp.OK).json(Resposta.ok({ conviteAceito: true, ...aceito }));
  };
}
