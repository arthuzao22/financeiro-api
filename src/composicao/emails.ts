import { PoliticaDeBloqueio } from '../domain/autenticacao/politica-de-bloqueio.js';
import { PoliticaDeTokenSenha } from '../domain/autenticacao/politica-de-token-senha.js';
import type { EnviadorDeEmail } from '../infra/email/enviador-de-email.js';
import { LogEnviadorDeEmail } from '../infra/email/log-enviador-de-email.js';
import { SmtpEnviadorDeEmail } from '../infra/email/smtp-enviador-de-email.js';
import type { EnfileiradorDeJobs, TarefaDaFila } from '../infra/jobs/tarefa-da-fila.js';
import type { DestinoDeEventos } from '../infra/outbox/evento-do-outbox.js';
import { CartasDeEmail } from '../modules/auth/emails/cartas-de-email.js';
import { EnfileirarConvite } from '../modules/auth/eventos/enfileirar-convite.destino.js';
import { EnfileirarEmail } from '../modules/auth/eventos/enfileirar-email.destino.js';
import {
  EVENTO_DE_CONVITE,
  EVENTOS_DE_AUTH,
  type TipoDeEmailDeAuth,
} from '../modules/auth/eventos/eventos-de-auth.js';
import { EmailDeAvisoDeBloqueio } from '../modules/auth/jobs/email-de-aviso-de-bloqueio.js';
import { EmailDeConvite } from '../modules/auth/jobs/email-de-convite.js';
import { EmailDeRedefinicao } from '../modules/auth/jobs/email-de-redefinicao.js';
import { EnviarEmailDeAuth } from '../modules/auth/jobs/enviar-email-de-auth.tarefa.js';
import type { PreparadorDeEmail } from '../modules/auth/jobs/preparador-de-email.js';
import { TokensSenhaRepository } from '../modules/auth/repositories/tokens-senha.repository.js';
import { UsuariosRepository } from '../modules/auth/repositories/usuarios.repository.js';
import { VinculosRepository } from '../modules/auth/repositories/vinculos.repository.js';
import { EmissorDeTokenSenha } from '../modules/auth/services/emissor-de-token-senha.js';
import type { Base } from './base.js';

const MINUTOS_POR_HORA = 60;
/** 3 novas tentativas (backoff dobrando a partir do primeiro intervalo). */
const TENTATIVAS_DO_EMAIL = 3;
/**
 * Folga sobre o intervalo mínimo entre links: a nova tentativa chega depois dele, senão a
 * `PoliticaDeTokenSenha` barraria a reemissão e o e-mail nunca sairia.
 */
const FOLGA_DA_RETENTATIVA_SEGUNDOS = 30;

/** O que o worker ganha com o e-mail: os destinos do outbox por tipo e a tarefa da fila. */
export interface PecasDeEmail {
  readonly destinos: ReadonlyMap<string, DestinoDeEventos>;
  readonly tarefas: readonly TarefaDaFila[];
}

/** SMTP com `SMTP_URL`; sem ela (só fora de produção, o `Env` garante), o log. */
function montarEnviador({ env, logger }: Base): EnviadorDeEmail {
  const { SMTP_URL, EMAIL_REMETENTE } = env.valores;
  if (SMTP_URL === undefined) return new LogEnviadorDeEmail(logger);
  return new SmtpEnviadorDeEmail({ url: SMTP_URL, remetente: EMAIL_REMETENTE });
}

function montarCartas(base: Base, tokens: PoliticaDeTokenSenha): CartasDeEmail {
  const bloqueio = new PoliticaDeBloqueio();
  return new CartasDeEmail(base.env.valores.WEB_ORIGEM, {
    redefinicaoMinutos: tokens.minutos('redefinir_senha'),
    conviteHoras: tokens.minutos('convite') / MINUTOS_POR_HORA,
    bloqueioMinutos: bloqueio.minutosDeBloqueio,
    falhasParaBloquear: bloqueio.maximoDeFalhas,
  });
}

function montarTarefa(base: Base): EnviarEmailDeAuth {
  const { banco } = base;
  const politica = new PoliticaDeTokenSenha();
  const usuarios = new UsuariosRepository();
  const tokens = new TokensSenhaRepository();
  const cartas = montarCartas(base, politica);
  const emissor = new EmissorDeTokenSenha(tokens, politica);
  const vinculos = new VinculosRepository();
  const preparadores = new Map<TipoDeEmailDeAuth, PreparadorDeEmail>([
    ['redefinicao', new EmailDeRedefinicao({ banco, usuarios, tokens, emissor, politica, cartas })],
    ['aviso_bloqueio', new EmailDeAvisoDeBloqueio(banco, usuarios, cartas)],
    ['convite', new EmailDeConvite({ banco, usuarios, vinculos, tokens, emissor, politica, cartas })],
  ]);
  const intervaloSegundos = politica.segundosEntreRedefinicoes + FOLGA_DA_RETENTATIVA_SEGUNDOS;
  return new EnviarEmailDeAuth(preparadores, montarEnviador(base), {
    tentativas: TENTATIVAS_DO_EMAIL,
    intervaloSegundos,
  });
}

/**
 * E-mails de identidade (S1.4): o outbox enfileira o job `auth.enviar-email` (redefinição de
 * senha, aviso de bloqueio, D28, e convite para a equipe, S1.7), que envia com retentativa.
 */
export function montarEmails(base: Base, fila: EnfileiradorDeJobs): PecasDeEmail {
  const destinos = new Map<string, DestinoDeEventos>([
    [EVENTOS_DE_AUTH.redefinicaoSolicitada, new EnfileirarEmail('redefinicao', fila)],
    [EVENTOS_DE_AUTH.contaBloqueada, new EnfileirarEmail('aviso_bloqueio', fila)],
    [EVENTO_DE_CONVITE, new EnfileirarConvite(fila)],
  ]);
  return { destinos, tarefas: [montarTarefa(base)] };
}
