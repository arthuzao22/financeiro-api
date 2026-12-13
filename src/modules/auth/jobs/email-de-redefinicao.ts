import type { PoliticaDeTokenSenha } from '../../../domain/autenticacao/politica-de-token-senha.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Email } from '../../../infra/email/enviador-de-email.js';
import type { CartasDeEmail } from '../emails/cartas-de-email.js';
import type { TokensSenhaRepository } from '../repositories/tokens-senha.repository.js';
import type { UsuariosRepository } from '../repositories/usuarios.repository.js';
import type { EmissorDeTokenSenha } from '../services/emissor-de-token-senha.js';
import type { PreparadorDeEmail } from './preparador-de-email.js';

export interface DependenciasDoEmailDeRedefinicao {
  readonly banco: Banco;
  readonly usuarios: UsuariosRepository;
  readonly tokens: TokensSenhaRepository;
  readonly emissor: EmissorDeTokenSenha;
  readonly politica: PoliticaDeTokenSenha;
  readonly cartas: CartasDeEmail;
}

/**
 * Emite o link de redefinição em `comUsuario` (o RLS de `usuarios` e `tokens_senha` deixa o
 * próprio usuário; o worker não precisa de `comSistema`). Não emite se a conta está inativa ou se
 * a `PoliticaDeTokenSenha` barra o ritmo (link pendente com menos de 2 min, 5 por hora): devolve
 * null e o job conclui sem erro. Cada execução que emite anula o link anterior.
 */
export class EmailDeRedefinicao implements PreparadorDeEmail {
  constructor(private readonly deps: DependenciasDoEmailDeRedefinicao) {}

  async preparar(usuarioId: string): Promise<Email | null> {
    return this.deps.banco.comUsuario(usuarioId, async (tx) => this.emitir(tx, usuarioId));
  }

  private async emitir(tx: Tx, usuarioId: string): Promise<Email | null> {
    const { usuarios, tokens, emissor, politica, cartas } = this.deps;
    const contato = await usuarios.obterContato(tx, usuarioId);
    if (!contato?.ativo) return null;
    const agora = new Date();
    const historico = await tokens.historicoDeRedefinicoes(tx, {
      usuarioId,
      desde: politica.inicioDaJanela(agora),
    });
    if (!politica.podeEmitirRedefinicao(historico, agora)) return null;
    const pedido = { usuarioId, finalidade: 'redefinir_senha', organizacaoId: null } as const;
    return cartas.redefinicao(contato.email, await emissor.emitir(tx, pedido));
  }
}
