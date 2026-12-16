import { PoliticaDeAvisoDeCadastro } from '../domain/autenticacao/politica-de-aviso-de-cadastro.js';
import { PoliticaDeBloqueio } from '../domain/autenticacao/politica-de-bloqueio.js';
import { PoliticaDeTokenSenha } from '../domain/autenticacao/politica-de-token-senha.js';
import type { EnviadorDeEmail } from '../infra/email/enviador-de-email.js';
import { LogEnviadorDeEmail } from '../infra/email/log-enviador-de-email.js';
import { SmtpEnviadorDeEmail } from '../infra/email/smtp-enviador-de-email.js';
import type {
  EnfileiradorDeJobs,
  PoliticaDeRetentativa,
  TarefaDaFila,
} from '../infra/jobs/tarefa-da-fila.js';
import type { DestinoDeEventos } from '../infra/outbox/evento-do-outbox.js';
import { CartasDeEmail } from '../modules/auth/emails/cartas-de-email.js';
import { EnfileirarConvite } from '../modules/auth/eventos/enfileirar-convite.destino.js';
import { EnfileirarEmailPorEndereco } from '../modules/auth/eventos/enfileirar-email-por-endereco.destino.js';
import { EnfileirarEmail } from '../modules/auth/eventos/enfileirar-email.destino.js';
import {
  EVENTO_CADASTRO_CONFIRMADO,
  EVENTO_DE_CONVITE,
  EVENTO_DOCUMENTO_EXISTENTE,
  EVENTOS_DE_AUTH,
  type TipoDeEmailDeAuth,
  type TipoDeEmailPorEndereco,
} from '../modules/auth/eventos/eventos-de-auth.js';
import { EmailDeAvisoDeBloqueio } from '../modules/auth/jobs/email-de-aviso-de-bloqueio.js';
import { EmailDeContaExistente } from '../modules/auth/jobs/email-de-conta-existente.js';
import { EmailDeConvite } from '../modules/auth/jobs/email-de-convite.js';
import { EmailDeRedefinicao } from '../modules/auth/jobs/email-de-redefinicao.js';
import { EmailDeVerificacaoDeCadastro } from '../modules/auth/jobs/email-de-verificacao-de-cadastro.js';
import { EnviarEmailDeAuth } from '../modules/auth/jobs/enviar-email-de-auth.tarefa.js';
import {
  type CartaPorEndereco,
  EnviarEmailPorEndereco,
} from '../modules/auth/jobs/enviar-email-por-endereco.tarefa.js';
import { EnfileirarNotificacaoDeCadastro } from '../modules/cadastro/eventos/enfileirar-notificacao-de-cadastro.destino.js';
import type { PreparadorDeEmail } from '../modules/auth/jobs/preparador-de-email.js';
import { ContaExistenteComTeto } from '../modules/auth/jobs/conta-existente-com-teto.js';
import { DocumentoExistenteComTeto } from '../modules/auth/jobs/documento-existente-com-teto.js';
import { TetoDeAvisosDeCadastro } from '../modules/auth/jobs/teto-de-avisos-de-cadastro.js';
import { AvisosDeCadastroRepository } from '../modules/auth/repositories/avisos-de-cadastro.repository.js';
import { TokensSenhaRepository } from '../modules/auth/repositories/tokens-senha.repository.js';
import { UsuariosRepository } from '../modules/auth/repositories/usuarios.repository.js';
import { VinculosRepository } from '../modules/auth/repositories/vinculos.repository.js';
import { EmissorDeTokenSenha } from '../modules/auth/services/emissor-de-token-senha.js';
import type { Base } from './base.js';
import { montarNotificacaoDeCadastro } from './cadastro.js';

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
    verificacaoHoras: tokens.minutos('verificar_email') / MINUTOS_POR_HORA,
    bloqueioMinutos: bloqueio.minutosDeBloqueio,
    falhasParaBloquear: bloqueio.maximoDeFalhas,
  });
}

/** Os e-mails do autocadastro (S2.5): verificação e conta existente (que pode reenviar a verificação). */
function preparadoresDoCadastro(
  base: Base,
  cartas: CartasDeEmail,
  emissor: EmissorDeTokenSenha,
): [TipoDeEmailDeAuth, PreparadorDeEmail][] {
  const { banco } = base;
  const usuarios = new UsuariosRepository();
  const vinculos = new VinculosRepository();
  const verificacao = new EmailDeVerificacaoDeCadastro({ banco, usuarios, vinculos, emissor, cartas });
  const contaExistente = new EmailDeContaExistente({ banco, usuarios, verificacao, cartas });
  return [
    ['verificacao_cadastro', verificacao],
    ['cadastro_conta_existente', new ContaExistenteComTeto(contaExistente, montarTetoDeAvisos(base))],
  ];
}

/** S2.5: teto diário por destinatário dos avisos do autocadastro (conta e documento existentes). */
function montarTetoDeAvisos(base: Base): TetoDeAvisosDeCadastro {
  const { banco, logger } = base;
  const avisos = new AvisosDeCadastroRepository();
  return new TetoDeAvisosDeCadastro({ banco, avisos, politica: new PoliticaDeAvisoDeCadastro(), logger });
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
    ...preparadoresDoCadastro(base, cartas, emissor),
  ]);
  return new EnviarEmailDeAuth(preparadores, montarEnviador(base), retentativaDoEmail(politica));
}

function retentativaDoEmail(politica: PoliticaDeTokenSenha): PoliticaDeRetentativa {
  const intervaloSegundos = politica.segundosEntreRedefinicoes + FOLGA_DA_RETENTATIVA_SEGUNDOS;
  return { tentativas: TENTATIVAS_DO_EMAIL, intervaloSegundos };
}

/** S2.5: o aviso de documento já cadastrado vai para o e-mail informado (sem usuário a reler). */
function montarTarefaPorEndereco(base: Base): EnviarEmailPorEndereco {
  const politica = new PoliticaDeTokenSenha();
  const cartas = montarCartas(base, politica);
  const documento = new DocumentoExistenteComTeto(
    (email) => cartas.cadastroDocumentoExistente(email),
    montarTetoDeAvisos(base),
  );
  const porTipo = new Map<TipoDeEmailPorEndereco, CartaPorEndereco>([
    ['cadastro_documento_existente', async (email) => documento.montar(email)],
  ]);
  return new EnviarEmailPorEndereco(porTipo, montarEnviador(base), retentativaDoEmail(politica));
}

/**
 * E-mails de identidade (S1.4): o outbox enfileira o job `auth.enviar-email` (redefinição de
 * senha, aviso de bloqueio, D28, convite para a equipe, S1.7, e os e-mails do autocadastro, S2.5),
 * que envia com retentativa. O aviso de documento já cadastrado (S2.5) vai pela fila por endereço,
 * e o cadastro confirmado vira o job que avisa os admins da plataforma.
 */
export function montarEmails(base: Base, fila: EnfileiradorDeJobs): PecasDeEmail {
  const destinos = new Map<string, DestinoDeEventos>([
    [EVENTOS_DE_AUTH.redefinicaoSolicitada, new EnfileirarEmail('redefinicao', fila)],
    [EVENTOS_DE_AUTH.contaBloqueada, new EnfileirarEmail('aviso_bloqueio', fila)],
    [EVENTO_DE_CONVITE, new EnfileirarConvite(fila)],
    [EVENTOS_DE_AUTH.verificacaoDeCadastro, new EnfileirarEmail('verificacao_cadastro', fila)],
    [EVENTOS_DE_AUTH.cadastroContaExistente, new EnfileirarEmail('cadastro_conta_existente', fila)],
    [EVENTO_DOCUMENTO_EXISTENTE, new EnfileirarEmailPorEndereco('cadastro_documento_existente', fila)],
    [EVENTO_CADASTRO_CONFIRMADO, new EnfileirarNotificacaoDeCadastro(fila)],
  ]);
  const tarefas = [montarTarefa(base), montarTarefaPorEndereco(base), montarNotificacaoDeCadastro(base)];
  return { destinos, tarefas };
}
