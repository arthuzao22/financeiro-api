import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import { Cursor, type Pagina } from '../../../shared/http/cursor.js';
import type { NotificacaoDto, NotificacaoMapper } from '../mappers/notificacao.mapper.js';
import type {
  EscopoDoUsuario,
  NotificacoesRepository,
  NovaNotificacao,
} from '../repositories/notificacoes.repository.js';
import type { EntradaListarNotificacoes } from '../validators/listar-notificacoes.validator.js';
import type { EntradaMarcarTodas } from '../validators/marcar-todas.validator.js';

/** Para quem vai o aviso: uma linha por usuário, na empresa dada (null: sem empresa). */
export interface DestinoDoAviso {
  readonly organizacaoId: string | null;
  readonly usuarioIds: readonly string[];
}

/** O conteúdo, igual para todos os destinatários. */
export interface Aviso {
  readonly tipo: string;
  readonly titulo: string;
  readonly corpo: string | null;
  readonly dados: Readonly<Record<string, string>>;
  /**
   * Campo de `dados` que identifica o aviso: se já houver um do mesmo tipo e empresa com ele,
   * não grava de novo. Ausente (ou o campo sem valor): grava sempre.
   */
  readonly chave?: string;
}

/** O mesmo aviso para vários usuários, sem empresa (S2.5: admins da plataforma). */
export interface AvisoSemEmpresa extends Aviso {
  readonly usuarioIds: readonly string[];
  readonly chave: string;
}

export interface DependenciasNotificacoes {
  readonly banco: Banco;
  readonly notificacoes: NotificacoesRepository;
  readonly mapper: NotificacaoMapper;
}

/**
 * Notificações. Gravação só pelo worker (`notificar`, na transação de quem chama, em
 * `comSistema`; outros módulos usam este service, nunca o repository). Leitura e "marcar como
 * lida" pelo próprio destinatário (S2.8): as sem empresa e as da empresa ativa da sessão, com o
 * contexto de banco da sessão (`comTenant` com empresa ativa, `comUsuario` sem).
 */
export class NotificacoesService {
  constructor(private readonly deps: DependenciasNotificacoes) {}

  /**
   * Uma linha por usuário (sem repetir); devolve quantas gravou (0 se o aviso já existia). O
   * `existe` + `criar` roda sob trava de transação da chave (empresa, tipo, campo, valor): sem
   * corrida entre duas entregas do mesmo evento.
   */
  async notificar(tx: Tx, destino: DestinoDoAviso, aviso: Aviso): Promise<number> {
    const valor = aviso.chave === undefined ? undefined : aviso.dados[aviso.chave];
    if (aviso.chave !== undefined && valor !== undefined) {
      const consulta = { organizacaoId: destino.organizacaoId, tipo: aviso.tipo, campo: aviso.chave, valor };
      await this.deps.notificacoes.travar(tx, consulta);
      if (await this.deps.notificacoes.existe(tx, consulta)) return 0;
    }
    return this.deps.notificacoes.criar(tx, this.linhas(destino, aviso));
  }

  /** Dos usuários dados, os que têm vínculo `ativo` com a empresa (no worker, em `comSistema`). */
  async membrosAtivos(tx: Tx, organizacaoId: string, usuarioIds: readonly string[]): Promise<string[]> {
    return this.deps.notificacoes.membrosAtivos(tx, organizacaoId, usuarioIds);
  }

  /** S2.5: o aviso sem empresa (cadastro confirmado → admins da plataforma). */
  async avisarSemEmpresa(tx: Tx, aviso: AvisoSemEmpresa): Promise<number> {
    const { usuarioIds, ...conteudo } = aviso;
    return this.notificar(tx, { organizacaoId: null, usuarioIds }, conteudo);
  }

  /** Mais recentes primeiro, por cursor. */
  async listar(escopo: EscopoDoUsuario, entrada: EntradaListarNotificacoes): Promise<Pagina<NotificacaoDto>> {
    const apos = entrada.cursor === undefined ? null : Cursor.decodificar(entrada.cursor);
    const consulta = {
      ...escopo,
      somenteNaoLidas: entrada.somenteNaoLidas,
      quantos: entrada.limite + 1,
      apos,
    };
    const linhas = await this.naSessao(escopo, async (tx) => this.deps.notificacoes.listar(tx, consulta));
    const pagina = linhas.slice(0, entrada.limite);
    const ultimo = pagina.at(-1);
    const temMais = linhas.length > entrada.limite && ultimo !== undefined;
    return {
      itens: pagina.map((linha) => this.deps.mapper.paraDto(linha)),
      proximoCursor: temMais ? Cursor.codificar({ criadoEm: ultimo.criadaEm, id: ultimo.id }) : null,
    };
  }

  async contar(escopo: EscopoDoUsuario): Promise<{ naoLidas: number }> {
    const naoLidas = await this.naSessao(escopo, async (tx) =>
      this.deps.notificacoes.contarNaoLidas(tx, escopo),
    );
    return { naoLidas };
  }

  /** Já lida: devolve como está (o `lida_em` não muda). De outro usuário ou empresa: 404. */
  async marcarLida(escopo: EscopoDoUsuario, id: string): Promise<NotificacaoDto> {
    const lida = await this.naSessao(escopo, async (tx) => {
      await this.deps.notificacoes.marcarLida(tx, escopo, id);
      return this.deps.notificacoes.obter(tx, escopo, id);
    });
    if (lida === null) throw new ErroNaoEncontrado('Notificação');
    return this.deps.mapper.paraDto(lida);
  }

  /** As não lidas do recorte da sessão (até `ate`, se vier). */
  async marcarTodas(escopo: EscopoDoUsuario, entrada: EntradaMarcarTodas): Promise<{ marcadas: number }> {
    const ate = entrada.ate === undefined ? null : new Date(entrada.ate);
    const marcadas = await this.naSessao(escopo, async (tx) =>
      this.deps.notificacoes.marcarTodas(tx, { ...escopo, ate }),
    );
    return { marcadas };
  }

  /** O contexto do RLS que a política de `notificacoes` espera: usuário + empresa ativa (ou nenhuma). */
  private async naSessao<T>(escopo: EscopoDoUsuario, operacao: (tx: Tx) => Promise<T>): Promise<T> {
    const { usuarioId, organizacaoId } = escopo;
    if (organizacaoId === null) return this.deps.banco.comUsuario(usuarioId, operacao);
    return this.deps.banco.comTenant({ organizacaoId, usuarioId }, operacao);
  }

  private linhas(destino: DestinoDoAviso, aviso: Aviso): NovaNotificacao[] {
    const { tipo, titulo, corpo, dados } = aviso;
    return [...new Set(destino.usuarioIds)].map((usuarioId) => ({
      id: novoUuidV7(),
      organizacaoId: destino.organizacaoId,
      usuarioId,
      tipo,
      titulo,
      corpo,
      dados,
    }));
  }
}
