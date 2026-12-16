import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { AssinadorCsrf } from '../../../infra/seguranca/assinador-csrf.js';
import { convertendoRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { ErroNaoAutenticado, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { LeitorDeModulos } from '../../../shared/http/leitor-de-modulos.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { SessaoAutenticada } from '../../../shared/http/requisicao.js';
import type { DadosDoMe, MeComCsrfDto, MeDto, MeMapper } from '../mappers/me.mapper.js';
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
  /**
   * Módulos ativos da empresa ativa (S2.2), lidos depois da transação de identidade, em
   * `comTenant`.
   */
  readonly modulos: LeitorDeModulos;
}

export interface ResultadoLogin {
  /** Vai só para o cookie `sid`. */
  readonly token: string;
  readonly me: MeComCsrfDto;
}

/** O que a transação de identidade lê para o /auth/me (os módulos vêm depois, em `comTenant`). */
type ColetaDoMe = Omit<DadosDoMe, 'modulos'>;

/** O que a transação do login entrega: o cookie e os dados do /auth/me, ainda sem os módulos. */
interface SessaoAbertaNoLogin {
  readonly token: string;
  readonly sessao: SessaoAutenticada;
  readonly dados: ColetaDoMe;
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
 * `comUsuario`: a sessão não tem empresa no contexto. Os módulos da empresa ativa (S2.2) são lidos
 * depois, em `comTenant` (o RLS da assinatura exige a empresa no contexto). A auditoria vai sem `organizacao_id`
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
    const aberta = await banco.comUsuario(usuarioId, async (tx) =>
      this.abrirSessao(tx, usuarioId, contexto.origem),
    );
    return { token: aberta.token, me: await this.comCsrf(aberta.sessao, aberta.dados) };
  }

  async me(sessao: SessaoAutenticada): Promise<MeComCsrfDto> {
    const dados = await this.deps.banco.comUsuario(sessao.usuarioId, async (tx) => this.coletar(tx, sessao));
    return this.comCsrf(sessao, dados);
  }

  /** Só para empresa `ativa` com vínculo `ativo`; senão 404 (não revela a empresa). */
  async trocarOrganizacao(pedido: PedidoDeTroca): Promise<MeDto> {
    const { sessao, organizacaoId, origem } = pedido;
    const { usuarioId } = sessao;
    const dados = await this.deps.banco.comUsuario(usuarioId, async (tx) => {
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
      return this.coletar(tx, { ...sessao, organizacaoAtivaId: organizacaoId });
    });
    return this.mapear(dados);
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
  private async abrirSessao(
    tx: Tx,
    usuarioId: string,
    origem: OrigemRequisicao,
  ): Promise<SessaoAbertaNoLogin> {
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
    return { token, sessao, dados: await this.coletar(tx, sessao) };
  }

  private async comCsrf(sessao: SessaoAutenticada, dados: ColetaDoMe): Promise<MeComCsrfDto> {
    return { ...(await this.mapear(dados)), csrfToken: this.deps.csrf.gerar(sessao.id) };
  }

  /** Perfil e vínculos, na transação de identidade (`comUsuario`). */
  private async coletar(tx: Tx, sessao: SessaoAutenticada): Promise<ColetaDoMe> {
    const { usuarios, vinculos } = this.deps;
    const perfil = await usuarios.obterPerfil(tx, sessao.usuarioId);
    const deEmpresa = await vinculos.listarDeEmpresa(tx, sessao.usuarioId);
    const grupos = await vinculos.listarDeGrupo(tx, sessao.usuarioId);
    const cadastros = await vinculos.listarCadastrosEmAnalise(tx, sessao.usuarioId);
    return { perfil, vinculos: deEmpresa, grupos, cadastros, organizacaoAtivaId: sessao.organizacaoAtivaId };
  }

  private async mapear(dados: ColetaDoMe): Promise<MeDto> {
    return this.deps.mapper.paraDto({ ...dados, modulos: await this.modulosDe(dados) });
  }

  /**
   * Módulos da empresa ativa, só se ela está entre os vínculos ativos lidos. Sem empresa ativa o
   * /auth/me sai com `organizacaoAtiva: null` e não há o que ler: null.
   */
  private async modulosDe(dados: ColetaDoMe): Promise<ModulosAtivos | null> {
    const organizacaoId = dados.organizacaoAtivaId;
    if (organizacaoId === null) return null;
    if (!dados.vinculos.some((vinculo) => vinculo.organizacaoId === organizacaoId)) return null;
    return this.deps.modulos.ativosDa({ usuarioId: dados.perfil.id, organizacaoId });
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
