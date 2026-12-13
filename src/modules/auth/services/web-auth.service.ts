import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { AssinadorCsrf } from '../../../infra/seguranca/assinador-csrf.js';
import { convertendoRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { ErroNaoAutenticado, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { SessaoAutenticada } from '../../../shared/http/requisicao.js';
import type { MeComCsrfDto, MeDto, MeMapper } from '../mappers/me.mapper.js';
import type { UsuariosRepository } from '../repositories/usuarios.repository.js';
import type { VinculosRepository } from '../repositories/vinculos.repository.js';
import type { EntradaLogin } from '../validators/login.validator.js';
import type { AutenticadorDeCredenciais } from './autenticador-de-credenciais.js';
import type { SessoesService } from './sessoes.service.js';

export interface DependenciasWebAuth {
  readonly banco: Banco;
  readonly autenticador: AutenticadorDeCredenciais;
  readonly sessoes: SessoesService;
  readonly usuarios: UsuariosRepository;
  readonly vinculos: VinculosRepository;
  readonly mapper: MeMapper;
  readonly auditor: Auditor;
  readonly csrf: AssinadorCsrf;
}

export interface ResultadoLogin {
  /** Vai só para o cookie `sid`. */
  readonly token: string;
  readonly me: MeComCsrfDto;
}

export interface ContextoDoLogin {
  readonly origem: OrigemRequisicao;
  /** Cookie de sessão que o navegador já mandou ('' sem ele). */
  readonly tokenAnterior: string;
}

export interface PedidoDeTroca {
  readonly sessao: SessaoAutenticada;
  readonly organizacaoId: string;
  readonly origem: OrigemRequisicao;
}

interface EventoDeSessao {
  readonly acao: 'auth.login' | 'auth.logout' | 'auth.trocar_organizacao';
  readonly sessao: SessaoAutenticada;
  readonly origem: OrigemRequisicao;
  readonly antes?: Readonly<Record<string, DadoAuditado>>;
  readonly depois?: Readonly<Record<string, DadoAuditado>>;
}

const credenciaisInvalidas = (): ErroNaoAutenticado => new ErroNaoAutenticado('credenciais_invalidas');
const organizacaoNaoEncontrada = (): ErroNaoEncontrado => new ErroNaoEncontrado('Organização');

/**
 * Login web, /auth/me, troca de organização e logout (`docs/02` §5.4 e §6). Tudo em
 * `comUsuario`: a sessão não tem empresa no contexto. A auditoria vai sem `organizacao_id`
 * (a política de INSERT só aceita a empresa do contexto ou nenhuma).
 */
export class WebAuthService {
  constructor(private readonly deps: DependenciasWebAuth) {}

  /**
   * `tokenAnterior`: o cookie de sessão que o navegador já tinha ('' sem ele); se ainda for
   * válido, essa sessão é revogada depois que a credencial confere.
   */
  async login(entrada: EntradaLogin, contexto: ContextoDoLogin): Promise<ResultadoLogin> {
    const { banco, autenticador, sessoes } = this.deps;
    const usuarioId = await autenticador.autenticar(entrada);
    await sessoes.revogarPorToken(contexto.tokenAnterior);
    return banco.comUsuario(usuarioId, async (tx) => this.abrirSessao(tx, usuarioId, contexto.origem));
  }

  async me(sessao: SessaoAutenticada): Promise<MeComCsrfDto> {
    return this.deps.banco.comUsuario(sessao.usuarioId, async (tx) => this.meComCsrf(tx, sessao));
  }

  /** Só para empresa `ativa` com vínculo `ativo`; senão 404 (não revela a empresa). */
  async trocarOrganizacao(pedido: PedidoDeTroca): Promise<MeDto> {
    const { sessao, organizacaoId, origem } = pedido;
    const { usuarioId } = sessao;
    return this.deps.banco.comUsuario(usuarioId, async (tx) => {
      if ((await this.deps.vinculos.obterAtivo(tx, { usuarioId, organizacaoId })) === null) {
        throw organizacaoNaoEncontrada();
      }
      const alvo = { sessaoId: sessao.id, usuarioId, organizacaoId };
      // Vínculo suspenso entre a conferência e o UPDATE: o RLS recusa (42501) → mesmo 404.
      const trocou = await convertendoRecusa(
        async () => this.deps.sessoes.trocarEmpresa(tx, alvo),
        organizacaoNaoEncontrada,
      );
      if (!trocou) throw new ErroNaoAutenticado('sessao_invalida');
      const antes = { organizacaoAtivaId: sessao.organizacaoAtivaId };
      const evento = { acao: 'auth.trocar_organizacao', sessao, origem, antes } as const;
      await this.auditar(tx, { ...evento, depois: { organizacaoAtivaId: organizacaoId } });
      return this.montar(tx, { ...sessao, organizacaoAtivaId: organizacaoId });
    });
  }

  async logout(sessao: SessaoAutenticada, origem: OrigemRequisicao): Promise<void> {
    await this.deps.banco.comUsuario(sessao.usuarioId, async (tx) => {
      await this.deps.sessoes.encerrar(tx, sessao.id);
      await this.auditar(tx, { acao: 'auth.logout', sessao, origem });
    });
  }

  /**
   * Na mesma transação: zera falhas (só se a conta não foi bloqueada no meio do caminho), abre a
   * sessão na primeira empresa ativa e audita. Bloqueio concorrente ou vínculo suspenso entre a
   * leitura e o INSERT (42501) → 401 `credenciais_invalidas`, sem sessão (a transação desfaz).
   */
  private async abrirSessao(tx: Tx, usuarioId: string, origem: OrigemRequisicao): Promise<ResultadoLogin> {
    const { usuarios, vinculos, sessoes } = this.deps;
    if (!(await usuarios.registrarSucesso(tx, usuarioId))) throw credenciaisInvalidas();
    const [primeiro] = await vinculos.listarDeEmpresa(tx, usuarioId);
    const organizacaoAtivaId = primeiro?.organizacaoId ?? null;
    const pedido = { usuarioId, organizacaoAtivaId, origem };
    const { id, token } = await convertendoRecusa(
      async () => sessoes.abrir(tx, pedido),
      credenciaisInvalidas,
    );
    const sessao = { id, usuarioId, organizacaoAtivaId };
    await this.auditar(tx, { acao: 'auth.login', sessao, origem, depois: { organizacaoAtivaId } });
    return { token, me: await this.meComCsrf(tx, sessao) };
  }

  private async meComCsrf(tx: Tx, sessao: SessaoAutenticada): Promise<MeComCsrfDto> {
    return { ...(await this.montar(tx, sessao)), csrfToken: this.deps.csrf.gerar(sessao.id) };
  }

  private async montar(tx: Tx, sessao: SessaoAutenticada): Promise<MeDto> {
    const { usuarios, vinculos, mapper } = this.deps;
    const perfil = await usuarios.obterPerfil(tx, sessao.usuarioId);
    const deEmpresa = await vinculos.listarDeEmpresa(tx, sessao.usuarioId);
    const grupos = await vinculos.listarDeGrupo(tx, sessao.usuarioId);
    return mapper.paraDto({
      perfil,
      vinculos: deEmpresa,
      grupos,
      organizacaoAtivaId: sessao.organizacaoAtivaId,
    });
  }

  private async auditar(tx: Tx, evento: EventoDeSessao): Promise<void> {
    const { acao, sessao, origem, antes, depois } = evento;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: null,
      usuarioId: sessao.usuarioId,
      acao,
      entidadeTipo: 'sessao',
      entidadeId: sessao.id,
      ...(antes === undefined ? {} : { antes }),
      ...(depois === undefined ? {} : { depois }),
      origem,
    });
  }
}
