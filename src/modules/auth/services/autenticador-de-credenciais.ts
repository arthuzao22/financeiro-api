import type { PoliticaDeBloqueio } from '../../../domain/autenticacao/politica-de-bloqueio.js';
import { ehSenhaInutilizavel } from '../../../domain/autenticacao/politica-de-senha.js';
import type { Banco } from '../../../infra/db/banco.js';
import type { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import type { HasherDeSenha } from '../../../infra/seguranca/hasher-de-senha.js';
import { ErroNaoAutenticado } from '../../../shared/errors/index.js';
import { EVENTOS_DE_AUTH, eventoDoUsuario } from '../eventos/eventos-de-auth.js';
import type { Credenciais, UsuariosRepository } from '../repositories/usuarios.repository.js';
import type { EntradaLogin } from '../validators/login.validator.js';

export interface DependenciasAutenticador {
  readonly banco: Banco;
  readonly usuarios: UsuariosRepository;
  readonly hasher: HasherDeSenha;
  readonly bloqueio: PoliticaDeBloqueio;
  readonly outbox: OutboxPublisher;
}

const SENHA_FICTICIA = 'senha-ficticia-para-tempo-constante';

/**
 * Confere e-mail e senha (`docs/02` §5.4, caminho do login). E-mail inexistente, usuário inativo,
 * conta bloqueada, senha inutilizável (`'!'`) ou senha errada: a mesma resposta (401
 * `credenciais_invalidas`) e um Argon2 de duração parecida (o fictício, quando o hash real não é
 * conferido). Só a senha errada de conta apta soma falha; a 5ª bloqueia por 15 min e avisa o dono
 * por e-mail (D28, pelo outbox). A falha é gravada numa transação própria, antes do erro, para
 * não ser desfeita.
 */
export class AutenticadorDeCredenciais {
  private hashFicticio: Promise<string> | null = null;

  /** O hash fictício nasce na montagem, para o primeiro login sem conta não ser mais lento. */
  constructor(private readonly deps: DependenciasAutenticador) {
    void this.hashParaTempo().catch(() => undefined);
  }

  /** Devolve o id do usuário. */
  async autenticar(entrada: EntradaLogin): Promise<string> {
    const { banco, usuarios, hasher } = this.deps;
    const credenciais = await banco.comUsuario(null, async (tx) =>
      usuarios.obterCredenciais(tx, entrada.email),
    );
    if (credenciais === null || !this.podeTentar(credenciais)) return this.recusarSemConferir(entrada.senha);
    if (!(await hasher.confere(credenciais.senhaHash, entrada.senha))) return this.recusar(credenciais.id);
    return credenciais.id;
  }

  private podeTentar(credenciais: Credenciais): boolean {
    if (!credenciais.ativo || ehSenhaInutilizavel(credenciais.senhaHash)) return false;
    return !this.deps.bloqueio.estaBloqueado(credenciais.bloqueadoAte, new Date());
  }

  private async recusar(usuarioId: string): Promise<never> {
    const { banco, usuarios, bloqueio, outbox } = this.deps;
    await banco.comUsuario(usuarioId, async (tx) => {
      const falhas = await usuarios.registrarFalha(tx, usuarioId);
      if (falhas === null || !bloqueio.deveBloquear(falhas)) return;
      if (!(await usuarios.bloquear(tx, { usuarioId, ate: bloqueio.bloqueioAte(new Date()) }))) return;
      // D28: o dono recebe um e-mail (worker, depois do COMMIT); a resposta segue o mesmo 401.
      await outbox.publicar(tx, eventoDoUsuario(EVENTOS_DE_AUTH.contaBloqueada, usuarioId));
    });
    throw new ErroNaoAutenticado('credenciais_invalidas');
  }

  /** Gasta o tempo de um Argon2 de verdade, para não revelar quais e-mails existem ou estão aptos. */
  private async recusarSemConferir(senha: string): Promise<never> {
    await this.deps.hasher.confere(await this.hashParaTempo(), senha);
    throw new ErroNaoAutenticado('credenciais_invalidas');
  }

  /** Uma geração só; se falhar, o cache é zerado e a próxima chamada tenta de novo. */
  private async hashParaTempo(): Promise<string> {
    this.hashFicticio ??= this.deps.hasher.gerarHash(SENHA_FICTICIA).catch((erro: unknown) => {
      this.hashFicticio = null;
      throw erro;
    });
    return this.hashFicticio;
  }
}
