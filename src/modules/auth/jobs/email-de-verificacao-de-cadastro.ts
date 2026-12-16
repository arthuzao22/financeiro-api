import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import type { CartasDeEmail } from '../emails/cartas-de-email.js';
import type { UsuariosRepository } from '../repositories/usuarios.repository.js';
import type { VinculosRepository } from '../repositories/vinculos.repository.js';
import type { EmissorDeTokenSenha } from '../services/emissor-de-token-senha.js';
import type { PreparadorDeEmail } from './preparador-de-email.js';

export interface DependenciasDoEmailDeVerificacao {
  readonly banco: Banco;
  readonly usuarios: UsuariosRepository;
  readonly vinculos: VinculosRepository;
  readonly emissor: EmissorDeTokenSenha;
  readonly cartas: CartasDeEmail;
}

/**
 * Verificação do e-mail do autocadastro (S2.5, D38): emite o link `verificar_email` (48 h, só o
 * sha256 no banco; anula os links de verificação pendentes) em `comUsuario` do próprio usuário,
 * como o convite (D29). Nada a enviar (null) se a conta está inativa, se já tem senha (já
 * confirmou ou entrou por outro caminho) ou se não há cadastro `auto` pendente com vínculo dela.
 */
export class EmailDeVerificacaoDeCadastro implements PreparadorDeEmail {
  constructor(private readonly deps: DependenciasDoEmailDeVerificacao) {}

  async preparar(usuarioId: string): Promise<Email | null> {
    return this.deps.banco.comUsuario(usuarioId, async (tx) => this.prepararNa(tx, usuarioId));
  }

  /** Na transação de quem chama (o aviso de conta existente reenvia a verificação por aqui). */
  async prepararNa(tx: Tx, usuarioId: string): Promise<Email | null> {
    const { usuarios, vinculos, emissor, cartas } = this.deps;
    const contato = await usuarios.obterContato(tx, usuarioId);
    if (!contato?.ativo || (await usuarios.temSenha(tx, usuarioId))) return null;
    const cadastro = await vinculos.obterCadastroPendente(tx, usuarioId);
    if (cadastro === null) return null;
    const token = await emissor.emitir(tx, { usuarioId, finalidade: 'verificar_email', organizacaoId: null });
    return cartas.verificacaoDeCadastro({ email: contato.email, organizacao: cadastro.nomeFantasia }, token);
  }
}
