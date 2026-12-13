import type { Email } from '../../../infra/email/enviador-de-email.js';

export interface DadosConvite {
  readonly email: string;
  /** Nome fantasia da empresa que convidou. */
  readonly organizacao: string;
}

/** Prazos citados nos textos (vêm da `PoliticaDeTokenSenha` e da `PoliticaDeBloqueio`). */
export interface ValidadesDosLinks {
  readonly redefinicaoMinutos: number;
  readonly conviteHoras: number;
  readonly bloqueioMinutos: number;
  readonly falhasParaBloquear: number;
}

/**
 * Textos dos e-mails de autenticação (adaptados do ZGo). Os links apontam para o painel
 * (`WEB_ORIGEM`), com o token na query: `/redefinir-senha?token=` e `/aceitar-convite?token=`.
 */
export class CartasDeEmail {
  constructor(
    private readonly webOrigem: string,
    private readonly validades: ValidadesDosLinks,
  ) {}

  redefinicao(email: string, token: string): Email {
    const link = this.link('/redefinir-senha', token);
    const { redefinicaoMinutos } = this.validades;
    return {
      para: email,
      assunto: 'Redefinição de senha',
      texto:
        `Recebemos um pedido para redefinir sua senha do ZFlow.\n\n` +
        `Use o link abaixo em até ${String(redefinicaoMinutos)} minutos:\n${link}\n\n` +
        'Se não foi você, ignore este e-mail: sua senha continua a mesma.',
    };
  }

  /** Para a S1.7 (equipe): convite para uma empresa. */
  convite(dados: DadosConvite, token: string): Email {
    const link = this.link('/aceitar-convite', token);
    return {
      para: dados.email,
      assunto: `Convite de ${dados.organizacao}`,
      texto:
        `${dados.organizacao} convidou você para o ZFlow.\n\n` +
        `Aceite em até ${String(this.validades.conviteHoras)} horas:\n${link}`,
    };
  }

  /** D28: a 5ª falha seguida de login bloqueou a conta. */
  contaBloqueada(email: string): Email {
    const link = new URL('/esqueci-senha', this.webOrigem).toString();
    const { falhasParaBloquear, bloqueioMinutos } = this.validades;
    return {
      para: email,
      assunto: 'Sua conta foi bloqueada temporariamente',
      texto:
        `Houve ${String(falhasParaBloquear)} tentativas seguidas de entrar na sua conta do ZFlow com a senha ` +
        `errada. Por segurança, o acesso ficou bloqueado por ${String(bloqueioMinutos)} minutos.\n\n` +
        `Se não foi você, redefina sua senha agora (isso também desbloqueia a conta):\n${link}`,
    };
  }

  private link(caminho: string, token: string): string {
    const url = new URL(caminho, this.webOrigem);
    url.searchParams.set('token', token);
    return url.toString();
  }
}
