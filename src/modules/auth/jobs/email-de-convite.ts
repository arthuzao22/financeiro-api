import type { PoliticaDeTokenSenha } from '../../../domain/autenticacao/politica-de-token-senha.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import type { CartasDeEmail } from '../emails/cartas-de-email.js';
import type { TokensSenhaRepository } from '../repositories/tokens-senha.repository.js';
import type { UsuariosRepository } from '../repositories/usuarios.repository.js';
import type { VinculosRepository } from '../repositories/vinculos.repository.js';
import type { EmissorDeTokenSenha } from '../services/emissor-de-token-senha.js';
import type { PreparadorDeEmail } from './preparador-de-email.js';

export interface DependenciasDoEmailDeConvite {
  readonly banco: Banco;
  readonly usuarios: UsuariosRepository;
  readonly vinculos: VinculosRepository;
  readonly tokens: TokensSenhaRepository;
  readonly emissor: EmissorDeTokenSenha;
  readonly politica: PoliticaDeTokenSenha;
  readonly cartas: CartasDeEmail;
}

interface Convidado {
  readonly usuarioId: string;
  readonly organizacaoId: string;
}

/**
 * Convite para uma empresa (S1.7, D29): emite o link em `comUsuario` do convidado (o RLS de
 * `tokens_senha` deixa o próprio usuário; o FK do token exige o vínculo da mesma empresa) e anula
 * os links de convite pendentes da mesma empresa. Nada a enviar (devolve null) se a conta está
 * inativa, se o vínculo não está mais `convidado` ou se a empresa não está `ativa`. Quem ainda não
 * tem senha recebe o convite para criar a conta; quem já tem, o convite para entrar e aceitar.
 * Teto global (D32 (l)): o destinatário que já recebeu 10 convites em 24 h, somando todas as
 * empresas, não recebe outro (descarte silencioso, como o ritmo da redefinição).
 */
export class EmailDeConvite implements PreparadorDeEmail {
  constructor(private readonly deps: DependenciasDoEmailDeConvite) {}

  async preparar(usuarioId: string, organizacaoId?: string): Promise<Email | null> {
    if (organizacaoId === undefined) return null;
    const convidado = { usuarioId, organizacaoId };
    return this.deps.banco.comUsuario(usuarioId, async (tx) => this.emitir(tx, convidado));
  }

  private async emitir(tx: Tx, convidado: Convidado): Promise<Email | null> {
    const { usuarios, vinculos, emissor, cartas } = this.deps;
    const { usuarioId, organizacaoId } = convidado;
    const contato = await usuarios.obterContato(tx, usuarioId);
    if (!contato?.ativo) return null;
    const organizacao = await vinculos.obterConvitePendente(tx, convidado);
    if (organizacao === null || !(await this.dentroDoTeto(tx, usuarioId))) return null;
    const temSenha = await usuarios.temSenha(tx, usuarioId);
    const token = await emissor.emitir(tx, { usuarioId, finalidade: 'convite', organizacaoId });
    const dados = { email: contato.email, organizacao };
    return temSenha ? cartas.conviteComConta(dados, token) : cartas.convite(dados, token);
  }

  private async dentroDoTeto(tx: Tx, usuarioId: string): Promise<boolean> {
    const { tokens, politica } = this.deps;
    const desde = politica.inicioDaJanelaDoConvite(new Date());
    return politica.podeEmitirConvite(await tokens.contarConvitesDesde(tx, { usuarioId, desde }));
  }
}
