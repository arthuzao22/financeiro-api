import type { PoliticaDeSessao } from '../../../domain/autenticacao/politica-de-sessao.js';
import type { DadosAtor, DadosDoVinculoDeGrupo } from '../../../domain/permissoes/ator.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { TokenOpaco } from '../../../infra/seguranca/token-opaco.js';
import { convertendoRecusa } from '../../../infra/sqlstate/recusa-de-permissao.js';
import { ErroNaoAutenticado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { SessaoValidada } from '../../../shared/http/requisicao.js';
import type { ValidadorDeSessao } from '../../../shared/http/validador-de-sessao.js';
import type {
  ChaveDaSessaoNaEmpresa,
  SessaoAberta,
  SessoesRepository,
  TrocaDeOrganizacao,
} from '../repositories/sessoes.repository.js';
import type {
  ChaveVinculo,
  VinculoDeEmpresa,
  VinculosRepository,
} from '../repositories/vinculos.repository.js';

export interface DependenciasSessoes {
  readonly banco: Banco;
  readonly sessoes: SessoesRepository;
  readonly vinculos: VinculosRepository;
  readonly politica: PoliticaDeSessao;
}

export interface PedidoDeSessao {
  readonly usuarioId: string;
  readonly organizacaoAtivaId: string | null;
  readonly origem: OrigemRequisicao;
}

export interface SessaoNova {
  readonly id: string;
  /** Vai só para o cookie `sid`; o banco guarda o sha256. */
  readonly token: string;
}

/** Resultado da conferência: a sessão foi revogada (o COMMIT grava a revogação) ou segue válida. */
type Conferencia =
  { readonly revogada: true } | { readonly revogada: false; readonly vinculo: DadosAtor | null };

const REVOGADA: Conferencia = Object.freeze({ revogada: true });

const invalida = (): ErroNaoAutenticado => new ErroNaoAutenticado('sessao_invalida');

/**
 * Ciclo de vida da sessão web: abrir (login), validar a cada requisição (`autenticar`), trocar a
 * empresa ativa e encerrar (logout).
 */
export class SessoesService implements ValidadorDeSessao {
  constructor(private readonly deps: DependenciasSessoes) {}

  async abrir(tx: Tx, pedido: PedidoDeSessao): Promise<SessaoNova> {
    const { token, hash } = TokenOpaco.gerar();
    const id = novoUuidV7();
    const { ip, userAgent } = pedido.origem;
    const expiraEm = this.deps.politica.expiraEm(new Date());
    const { usuarioId, organizacaoAtivaId } = pedido;
    await this.deps.sessoes.criar(tx, {
      id,
      usuarioId,
      tokenHash: hash,
      organizacaoAtivaId,
      expiraEm,
      ip,
      userAgent,
    });
    return { id, token };
  }

  /**
   * sha256 do cookie → `auth_sessao_por_token` (sem contexto; o hash recebido como cookie vira
   * outro hash e não acha nada). Depois, em `comUsuario`, lê o vínculo ativo com a empresa ativa
   * (e o do grupo dela) antes de tocar a sessão: vínculo suspenso ou empresa fora de `ativa`
   * revogam a sessão (401, nunca o 500 do RLS no UPDATE de `ultimo_uso_em`). O vínculo lido volta
   * junto, para o `contextoOrg` montar o `Ator` sem uma terceira transação.
   */
  async validar(token: string): Promise<SessaoValidada> {
    if (!TokenOpaco.FORMATO.test(token)) throw invalida();
    const { banco, sessoes, politica } = this.deps;
    const agora = new Date();
    const sessao = await banco.comUsuario(null, async (tx) =>
      sessoes.obterAbertaPorHash(tx, TokenOpaco.hash(token)),
    );
    if (sessao === null || !politica.estaEmUso(sessao.ultimoUsoEm, agora)) throw invalida();
    const conferencia = await banco.comUsuario(sessao.usuarioId, async (tx) =>
      this.conferir(tx, sessao, agora),
    );
    if (conferencia.revogada) throw invalida();
    const { id, usuarioId, organizacaoAtivaId } = sessao;
    return { sessao: { id, usuarioId, organizacaoAtivaId }, vinculo: conferencia.vinculo };
  }

  /**
   * Login com um cookie de sessão ainda válido no navegador (de qualquer usuário): a sessão
   * antiga é revogada, para não ficarem duas abertas no mesmo navegador. Token inválido: nada.
   */
  async revogarPorToken(token: string): Promise<void> {
    if (!TokenOpaco.FORMATO.test(token)) return;
    const { banco, sessoes } = this.deps;
    const sessao = await banco.comUsuario(null, async (tx) =>
      sessoes.obterAbertaPorHash(tx, TokenOpaco.hash(token)),
    );
    if (sessao === null) return;
    await banco.comUsuario(sessao.usuarioId, async (tx) => sessoes.revogar(tx, sessao.id));
  }

  /** `false` se a sessão foi revogada no meio do caminho (logout concorrente). */
  async trocarEmpresa(tx: Tx, troca: TrocaDeOrganizacao): Promise<boolean> {
    return this.deps.sessoes.definirOrganizacao(tx, troca);
  }

  /**
   * Suspensão do vínculo (S1.7, módulo equipe): derruba, na transação de quem suspende, as sessões
   * do usuário abertas nesta empresa. Devolve quantas.
   */
  async revogarDoUsuarioNaEmpresa(tx: Tx, chave: ChaveDaSessaoNaEmpresa): Promise<number> {
    return this.deps.sessoes.revogarDoUsuarioNaEmpresa(tx, chave);
  }

  /**
   * Suspensão da empresa pela plataforma (S2.4b, módulo plataforma): derruba, na transação de quem
   * suspende (`comAdmin`), todas as sessões abertas nesta empresa. Devolve quantas.
   */
  async revogarDaEmpresa(tx: Tx, organizacaoId: string): Promise<number> {
    return this.deps.sessoes.revogarDaEmpresa(tx, organizacaoId);
  }

  async encerrar(tx: Tx, sessaoId: string): Promise<void> {
    await this.deps.sessoes.revogar(tx, sessaoId);
  }

  private async conferir(tx: Tx, sessao: SessaoAberta, agora: Date): Promise<Conferencia> {
    const { sessoes, politica } = this.deps;
    const { organizacaoAtivaId: organizacaoId, usuarioId } = sessao;
    const vinculo = organizacaoId === null ? null : await this.vinculoAtivo(tx, { usuarioId, organizacaoId });
    if (organizacaoId !== null && vinculo === null) {
      await sessoes.revogar(tx, sessao.id);
      return REVOGADA;
    }
    if (!politica.precisaRegistrarUso(sessao.ultimoUsoEm, agora)) return { revogada: false, vinculo };
    // Vínculo suspenso entre a conferência acima e o UPDATE: o RLS recusa (42501) → 401.
    await convertendoRecusa(async () => sessoes.registrarUso(tx, sessao.id), invalida);
    return { revogada: false, vinculo };
  }

  /** Vínculo ativo na empresa ativa e, se a empresa é de um grupo, o vínculo ativo com ele. */
  private async vinculoAtivo(tx: Tx, chave: ChaveVinculo): Promise<DadosAtor | null> {
    const daEmpresa = await this.deps.vinculos.obterAtivo(tx, chave);
    if (daEmpresa === null) return null;
    const grupo = await this.vinculoDeGrupo(tx, chave.usuarioId, daEmpresa);
    const { organizacaoId, papel, permissoesExtra, permissoesNegadas } = daEmpresa;
    const dados = { usuarioId: chave.usuarioId, organizacaoId, papel, permissoesExtra, permissoesNegadas };
    return grupo === null ? dados : { ...dados, grupo };
  }

  private async vinculoDeGrupo(
    tx: Tx,
    usuarioId: string,
    empresa: VinculoDeEmpresa,
  ): Promise<DadosDoVinculoDeGrupo | null> {
    if (empresa.grupoId === null) return null;
    const vinculo = await this.deps.vinculos.obterDeGrupo(tx, { usuarioId, grupoId: empresa.grupoId });
    if (vinculo === null) return null;
    const { grupoId, papel, permissoesExtra, permissoesNegadas } = vinculo;
    return { grupoId, papel, permissoesExtra, permissoesNegadas };
  }
}
