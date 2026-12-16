import type { PoliticaDeSenha } from '../../../domain/autenticacao/politica-de-senha.js';
import type { FinalidadeTokenSenha } from '../../../domain/autenticacao/politica-de-token-senha.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import type { HasherDeSenha } from '../../../infra/seguranca/hasher-de-senha.js';
import { TokenOpaco } from '../../../infra/seguranca/token-opaco.js';
import { convertendoRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { SessaoAutenticada } from '../../../shared/http/requisicao.js';
import { EVENTOS_DE_AUTH, eventoDeCadastroConfirmado, eventoDoUsuario } from '../eventos/eventos-de-auth.js';
import type { SessoesRepository } from '../repositories/sessoes.repository.js';
import type { TokenSenhaValido, TokensSenhaRepository } from '../repositories/tokens-senha.repository.js';
import type { UsuariosRepository } from '../repositories/usuarios.repository.js';
import type { VinculosRepository } from '../repositories/vinculos.repository.js';

export interface DependenciasSenha {
  readonly banco: Banco;
  readonly usuarios: UsuariosRepository;
  readonly tokens: TokensSenhaRepository;
  readonly sessoes: SessoesRepository;
  readonly vinculos: VinculosRepository;
  readonly hasher: HasherDeSenha;
  readonly politica: PoliticaDeSenha;
  readonly outbox: OutboxPublisher;
  readonly auditor: Auditor;
}

/** Token do link + senha nova (redefinição e aceite de convite de conta nova). */
export interface SenhaComToken {
  readonly token: string;
  readonly senha: string;
}

/** Convite de uma empresa, já conferido: `organizacaoId` não é nulo. */
interface Convite extends TokenSenhaValido {
  readonly organizacaoId: string;
}

export interface ConviteAceito {
  readonly organizacaoId: string;
}

/** O que a confirmação do autocadastro grava na auditoria e no evento. */
interface Confirmacao {
  readonly usuarioId: string;
  /** A senha do link foi gravada (false: o usuário já tinha senha, que não muda). */
  readonly senhaDefinida: boolean;
  readonly origem: OrigemRequisicao;
}

const tokenInvalido = (): ErroRegra => new ErroRegra('token_invalido');
const conviteExigeLogin = (): ErroRegra => new ErroRegra('convite_exige_login');

/**
 * Esqueci a senha, redefinir pelo link e aceitar convite (`docs/02` §5.4). A leitura do token é
 * a única sem contexto (`auth_token_senha_por_hash`); o consumo, a troca de senha e o vínculo
 * vão numa transação só, sem savepoint (o trigger de `usuarios` exige o token consumido na mesma
 * transação para marcar o e-mail como verificado). Nenhuma das rotas abre sessão.
 */
export class SenhaService {
  constructor(private readonly deps: DependenciasSenha) {}

  /**
   * Não revela se o e-mail existe: a resposta é a mesma e o caminho também (uma transação só, que
   * lê pela função `auth_usuario_por_email`; o tempo difere só pelo INSERT no outbox). Usuário
   * ativo ganha o evento; o token e o e-mail saem no worker, depois do COMMIT (`EnvioDaRedefinicao`).
   */
  async solicitarRedefinicao(email: string): Promise<void> {
    const { banco, usuarios, outbox } = this.deps;
    await banco.comUsuario(null, async (tx) => {
      const credenciais = await usuarios.obterCredenciais(tx, email);
      if (!credenciais?.ativo) return;
      await outbox.publicar(tx, eventoDoUsuario(EVENTOS_DE_AUTH.redefinicaoSolicitada, credenciais.id));
    });
  }

  /**
   * Troca a senha, consome o token (e anula outros links de redefinição), zera falhas e bloqueio
   * (D28), marca o e-mail como verificado e revoga todas as sessões do usuário.
   */
  async redefinir(entrada: SenhaComToken, origem: OrigemRequisicao): Promise<void> {
    this.exigirSenhaForte(entrada.senha);
    const token = await this.tokenValido(entrada.token, 'redefinir_senha');
    const senhaHash = await this.deps.hasher.gerarHash(entrada.senha);
    const { banco, usuarios, tokens, sessoes } = this.deps;
    const { usuarioId } = token;
    await banco.comUsuario(usuarioId, async (tx) => {
      await this.consumir(tx, token);
      if (!(await usuarios.definirSenha(tx, { usuarioId, senhaHash, somenteSemSenha: false }))) {
        throw tokenInvalido();
      }
      await tokens.anularPendentes(tx, { usuarioId, finalidade: 'redefinir_senha', organizacaoId: null });
      const sessoesRevogadas = await sessoes.revogarTodas(tx, usuarioId);
      await this.deps.auditor.registrar(tx, {
        organizacaoId: null,
        usuarioId,
        acao: 'auth.redefinir_senha',
        entidadeTipo: 'usuario',
        entidadeId: usuarioId,
        depois: { sessoesRevogadas },
        origem,
      });
    });
  }

  /**
   * Conta nova (senha inutilizável `'!'`): define a senha e aceita o convite. Quem já tem senha
   * recebe 422 `convite_exige_login` e aceita pela rota com sessão, sem trocar a senha.
   *
   * Convidado `'!'` que usa "esqueci a senha" (decidido: pode): o link prova o e-mail e ele define
   * a senha; o vínculo segue `convidado` e o aceite passa a ser pela rota logada (o
   * `convite_exige_login` desta rota orienta isso).
   */
  async aceitarConvite(entrada: SenhaComToken, origem: OrigemRequisicao): Promise<ConviteAceito> {
    this.exigirSenhaForte(entrada.senha);
    const convite = await this.conviteValido(entrada.token);
    const { banco, usuarios, hasher } = this.deps;
    const { usuarioId, organizacaoId } = convite;
    if (await banco.comUsuario(usuarioId, async (tx) => usuarios.temSenha(tx, usuarioId))) {
      throw conviteExigeLogin();
    }
    const senhaHash = await hasher.gerarHash(entrada.senha);
    await banco.comTenant({ organizacaoId, usuarioId }, async (tx) => {
      await this.consumir(tx, convite);
      const troca = { usuarioId, senhaHash, somenteSemSenha: true };
      if (!(await usuarios.definirSenha(tx, troca))) throw conviteExigeLogin();
      await this.ativarVinculo(tx, convite, origem);
    });
    return { organizacaoId };
  }

  /** Quem já tem senha, logado: o token precisa ser do próprio usuário da sessão. */
  async aceitarConviteLogado(
    token: string,
    sessao: SessaoAutenticada,
    origem: OrigemRequisicao,
  ): Promise<ConviteAceito> {
    const convite = await this.conviteValido(token);
    const { usuarioId, organizacaoId } = convite;
    if (usuarioId !== sessao.usuarioId) throw tokenInvalido();
    await this.deps.banco.comTenant({ organizacaoId, usuarioId }, async (tx) => {
      await this.consumir(tx, convite);
      await this.deps.usuarios.marcarEmailVerificado(tx, usuarioId);
      await this.ativarVinculo(tx, convite, origem);
    });
    return { organizacaoId };
  }

  /**
   * Autocadastro (S2.5, D38): o link `verificar_email` prova o e-mail. Consome o token (e anula os
   * outros links de verificação), define a senha só se a conta ainda tem a inutilizável (`'!'`),
   * marca o e-mail como verificado, audita `cadastro.confirmado` e publica o evento que avisa a
   * plataforma. Tudo em `comUsuario` do dono do token, numa transação, sem savepoint (o trigger de
   * `usuarios` exige o token consumido na mesma transação). Token vencido, usado ou de outra
   * finalidade: 422 `token_invalido`, como na redefinição.
   */
  async confirmarCadastro(entrada: SenhaComToken, origem: OrigemRequisicao): Promise<void> {
    this.exigirSenhaForte(entrada.senha);
    const token = await this.tokenValido(entrada.token, 'verificar_email');
    const senhaHash = await this.deps.hasher.gerarHash(entrada.senha);
    const { usuarioId } = token;
    await this.deps.banco.comUsuario(usuarioId, async (tx) => {
      await this.consumir(tx, token);
      const troca = { usuarioId, senhaHash, somenteSemSenha: true };
      const senhaDefinida = await this.deps.usuarios.definirSenha(tx, troca);
      await this.deps.usuarios.marcarEmailVerificado(tx, usuarioId);
      await this.deps.tokens.anularPendentes(tx, {
        usuarioId,
        finalidade: 'verificar_email',
        organizacaoId: null,
      });
      await this.registrarConfirmacao(tx, { usuarioId, senhaDefinida, origem });
    });
  }

  private async registrarConfirmacao(tx: Tx, confirmacao: Confirmacao): Promise<void> {
    const { usuarioId, senhaDefinida, origem } = confirmacao;
    const cadastro = await this.deps.vinculos.obterCadastroPendente(tx, usuarioId);
    const organizacaoId = cadastro?.organizacaoId ?? null;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: null,
      usuarioId,
      acao: 'cadastro.confirmado',
      entidadeTipo: 'usuario',
      entidadeId: usuarioId,
      depois: { emailVerificado: true, senhaDefinida, organizacaoId },
      origem,
    });
    await this.deps.outbox.publicar(tx, eventoDeCadastroConfirmado({ usuarioId, organizacaoId }));
  }

  private exigirSenhaForte(senha: string): void {
    const motivo = this.deps.politica.motivoDeRecusa(senha);
    if (motivo !== null) throw new ErroRegra('senha_fraca', { motivo });
  }

  /** Token fora do formato, inexistente, usado, vencido, de usuário inativo ou de outra finalidade. */
  private async tokenValido(token: string, finalidade: FinalidadeTokenSenha): Promise<TokenSenhaValido> {
    if (!TokenOpaco.FORMATO.test(token)) throw tokenInvalido();
    const { banco, tokens } = this.deps;
    const valido = await banco.comUsuario(null, async (tx) =>
      tokens.obterValidoPorHash(tx, TokenOpaco.hash(token)),
    );
    if (valido?.finalidade !== finalidade) throw tokenInvalido();
    return valido;
  }

  private async conviteValido(token: string): Promise<Convite> {
    const valido = await this.tokenValido(token, 'convite');
    const { organizacaoId } = valido;
    if (organizacaoId === null) throw tokenInvalido();
    return { ...valido, organizacaoId };
  }

  /** Corrida (dois pedidos com o mesmo link) ou prazo vencido no meio do caminho: 422. */
  private async consumir(tx: Tx, token: TokenSenhaValido): Promise<void> {
    if (!(await this.deps.tokens.consumir(tx, token.id))) throw tokenInvalido();
  }

  /**
   * O vínculo sai de `convidado` (só o próprio convidado: trigger), em empresa `ativa`. Suspenso,
   * já aceito ou empresa fora de `ativa`: 422 `token_invalido` e a transação desfaz o consumo.
   */
  private async ativarVinculo(tx: Tx, convite: Convite, origem: OrigemRequisicao): Promise<void> {
    const { usuarioId, organizacaoId } = convite;
    const vinculoId = await convertendoRecusa(
      async () => this.deps.vinculos.aceitarConvite(tx, { usuarioId, organizacaoId }),
      tokenInvalido,
    );
    if (vinculoId === null) throw tokenInvalido();
    await this.deps.auditor.registrar(tx, {
      organizacaoId,
      usuarioId,
      acao: 'auth.aceitar_convite',
      entidadeTipo: 'organizacao_usuario',
      entidadeId: vinculoId,
      antes: { status: 'convidado' },
      depois: { status: 'ativo' },
      origem,
    });
  }
}
