import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import type { CartasDeEmail } from '../emails/cartas-de-email.js';
import type { UsuariosRepository } from '../repositories/usuarios.repository.js';
import type { EmailDeVerificacaoDeCadastro } from './email-de-verificacao-de-cadastro.js';
import type { PreparadorDeEmail } from './preparador-de-email.js';

export interface DependenciasDoEmailDeContaExistente {
  readonly banco: Banco;
  readonly usuarios: UsuariosRepository;
  readonly verificacao: EmailDeVerificacaoDeCadastro;
  readonly cartas: CartasDeEmail;
}

/**
 * Autocadastro com e-mail que já tem conta (S2.5, D38). Se a conta ainda não tem senha e tem um
 * cadastro `auto` pendente (a pessoa refez o cadastro sem ter confirmado), reenvia a verificação;
 * senão, avisa que a conta existe (entrar ou "esqueci a senha"). Conta inativa: nada.
 */
export class EmailDeContaExistente implements PreparadorDeEmail {
  constructor(private readonly deps: DependenciasDoEmailDeContaExistente) {}

  async preparar(usuarioId: string): Promise<Email | null> {
    return this.deps.banco.comUsuario(usuarioId, async (tx) => this.montar(tx, usuarioId));
  }

  private async montar(tx: Tx, usuarioId: string): Promise<Email | null> {
    const contato = await this.deps.usuarios.obterContato(tx, usuarioId);
    if (!contato?.ativo) return null;
    const verificacao = await this.deps.verificacao.prepararNa(tx, usuarioId);
    return verificacao ?? this.deps.cartas.cadastroContaExistente(contato.email);
  }
}
