import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import {
  ErroConflito,
  ErroNaoEncontrado,
  ErroRegra,
  ErroTransicao,
  ErroValidacao,
} from '../../../shared/errors/index.js';
import { Cursor, type Pagina } from '../../../shared/http/cursor.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ConjuntoDeRegras } from '../../../shared/validators/conjunto-de-regras.js';
import { eventoDeConvite } from '../../auth/eventos/eventos-de-auth.js';
import type { MembroDto, MembroMapper } from '../mappers/membro.mapper.js';
import type { ContextoDeConcessao } from '../regras/nao-conceder-alem-do-proprio.regra.js';
import type { ContextoDoUltimoAdmin } from '../regras/nao-remover-ultimo-admin.regra.js';
import type { ContextoDoRitmo } from '../regras/ritmo-do-convite.regra.js';
import {
  ACAO_CONVIDAR,
  ACAO_REENVIAR,
  type AcessoDoMembro,
  type ChaveDoUsuarioNaEmpresa,
  type DadosDoMembro,
  type EquipeRepository,
  type StatusDoMembro,
  type UsuarioDoEmail,
} from '../repositories/equipe.repository.js';
import type { EntradaAlterarMembro } from '../validators/alterar-membro.validator.js';
import type { EntradaConvidar } from '../validators/convidar.validator.js';
import type { EntradaListarEquipe } from '../validators/listar-equipe.validator.js';
import { normalizarPermissoes, permissoesNasDuasListas } from '../validators/permissoes-do-membro.js';

/** Regras da equipe, cada uma no seu contexto. */
export interface RegrasDaEquipe {
  /** D32 (b): a empresa nunca fica sem admin efetivo. */
  readonly ultimoAdmin: ConjuntoDeRegras<ContextoDoUltimoAdmin>;
  /** D32 (k): ninguém concede acima do que tem. */
  readonly concessao: ConjuntoDeRegras<ContextoDeConcessao>;
  /** D32 (l): ritmo do convite por empresa e por vínculo. */
  readonly ritmo: ConjuntoDeRegras<ContextoDoRitmo>;
}

/** O que a equipe usa do módulo auth (pelo service dele): derrubar as sessões na empresa. */
export interface RevogadorDeSessoes {
  revogarDoUsuarioNaEmpresa(tx: Tx, chave: ChaveDoUsuarioNaEmpresa): Promise<number>;
}

export interface DependenciasEquipe {
  readonly banco: Banco;
  readonly equipe: EquipeRepository;
  readonly sessoes: RevogadorDeSessoes;
  readonly regras: RegrasDaEquipe;
  readonly mapper: MembroMapper;
  readonly auditor: Auditor;
  readonly outbox: OutboxPublisher;
}

export interface PedidoDeConvite {
  readonly ator: Ator;
  readonly entrada: EntradaConvidar;
  readonly origem: OrigemRequisicao;
}

/** Ação sobre um vínculo (`:id`), sempre com a versão lida pelo cliente (D32 (h)). */
export interface PedidoSobreMembro<E extends { readonly versao: number }> {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: E;
  readonly origem: OrigemRequisicao;
}

/** Um convite em andamento: o pedido, a chave do vínculo e o acesso já normalizado. */
interface Convite {
  readonly pedido: PedidoDeConvite;
  readonly chave: ChaveDoUsuarioNaEmpresa;
  readonly acesso: AcessoDoMembro;
}

/** Suspender e reativar: de onde a ação parte e aonde chega (D32 (d) e (e)). */
interface TransicaoDoMembro {
  readonly acao: 'suspender' | 'reativar';
  readonly de: StatusDoMembro;
  readonly para: StatusDoMembro;
  /** Suspender derruba as sessões abertas do usuário nesta empresa. */
  readonly revogaSessoes: boolean;
}

const SUSPENDER: TransicaoDoMembro = {
  acao: 'suspender',
  de: 'ativo',
  para: 'suspenso',
  revogaSessoes: true,
};
const REATIVAR: TransicaoDoMembro = { acao: 'reativar', de: 'suspenso', para: 'ativo', revogaSessoes: false };

/** Nome da entidade na auditoria e no erro de transição. */
const ENTIDADE = 'organizacao_usuario';
const CAMPOS_DO_ACESSO = ['papel', 'permissoesExtra', 'permissoesNegadas'] as const;

interface Registro {
  readonly acao: string;
  readonly vinculoId: string;
  readonly antes?: Readonly<Record<string, DadoAuditado>>;
  readonly depois: Readonly<Record<string, DadoAuditado>>;
}

interface Mudanca {
  readonly antes: DadoAuditadoDoMembro;
  readonly depois: DadoAuditadoDoMembro;
}

type DadoAuditadoDoMembro = Readonly<Record<string, DadoAuditado>>;

/** O vínculo antes e depois da ação (para a regra do último admin). */
interface MudancaDoMembro {
  readonly antes: DadosDoMembro;
  readonly depois: DadosDoMembro;
}

const membroNaoEncontrado = (): ErroNaoEncontrado => new ErroNaoEncontrado('Membro');
const estadoAlterado = (versao?: number): ErroConflito =>
  new ErroConflito('estado_alterado', versao === undefined ? {} : { versao });

function existente(dados: DadosDoMembro | null): DadosDoMembro {
  if (dados === null) throw membroNaoEncontrado();
  return dados;
}

/** Listas sem repetição e na ordem do catálogo: ordem diferente não conta como mudança. */
function acessoDe(dados: AcessoDoMembro): AcessoDoMembro {
  return {
    papel: dados.papel,
    permissoesExtra: normalizarPermissoes(dados.permissoesExtra),
    permissoesNegadas: normalizarPermissoes(dados.permissoesNegadas),
  };
}

/** O que veio no PATCH substitui o gravado; o resto fica. */
function acessoNovo(atual: DadosDoMembro, entrada: EntradaAlterarMembro): AcessoDoMembro {
  return acessoDe({
    papel: entrada.papel ?? atual.papel,
    permissoesExtra: entrada.permissoesExtra ?? atual.permissoesExtra,
    permissoesNegadas: entrada.permissoesNegadas ?? atual.permissoesNegadas,
  });
}

/** Só uma lista no PATCH: confere contra a outra, a gravada (o validator só vê o corpo). */
function exigirListasDisjuntas(acesso: AcessoDoMembro): void {
  const repetidas = permissoesNasDuasListas(acesso);
  if (repetidas.length === 0) return;
  const mensagem = `Permissão extra e negada ao mesmo tempo: ${repetidas.join(', ')}`;
  throw new ErroValidacao('validacao', [{ caminho: 'permissoesNegadas', mensagem }]);
}

function mesmoValor(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** `antes`/`depois` só com os campos do acesso que mudaram, mais a `versao`. */
function diferencaDoAcesso(antes: DadosDoMembro, depois: DadosDoMembro): Mudanca {
  const campos = CAMPOS_DO_ACESSO.filter((campo) => !mesmoValor(antes[campo], depois[campo]));
  const valores = (dados: DadosDoMembro): DadoAuditadoDoMembro => ({
    ...Object.fromEntries(campos.map((campo) => [campo, dados[campo]])),
    versao: dados.versao,
  });
  return { antes: valores(antes), depois: valores(depois) };
}

/**
 * Equipe da empresa ativa (`docs/03` S1.7, D32). Uma transação por ação, em `comTenant` do
 * `Ator`; auditoria `equipe.*` e evento do convite (outbox) na mesma transação. O status do
 * vínculo muda por `UPDATE ... WHERE status = :de AND versao = :lida`, como o aceite da S1.4
 * (a tabela não está em `TABELAS_COM_ESTADO`; a auditoria segue o catálogo `equipe.*`).
 */
export class EquipeService {
  constructor(private readonly deps: DependenciasEquipe) {}

  /** Todos os vínculos da empresa (qualquer status), mais recentes primeiro, por cursor. */
  async listar(ator: Ator, entrada: EntradaListarEquipe): Promise<Pagina<MembroDto>> {
    const apos = entrada.cursor === undefined ? null : Cursor.decodificar(entrada.cursor);
    const consulta = { organizacaoId: ator.organizacaoId, quantos: entrada.limite + 1, apos };
    const linhas = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.comEmailDosConvidados(tx, await this.deps.equipe.listar(tx, consulta)),
    );
    const pagina = linhas.slice(0, entrada.limite);
    const ultimo = pagina.at(-1);
    const temMais = linhas.length > entrada.limite && ultimo !== undefined;
    return {
      itens: pagina.map((dados) => this.deps.mapper.paraDto(dados, ator)),
      proximoCursor: temMais ? Cursor.codificar({ criadoEm: ultimo.criadoEm, id: ultimo.id }) : null,
    };
  }

  /**
   * D32 (a), (k), (l). E-mail sem conta: cria a conta "zerada" (senha `'!'`). Sem vínculo: cria
   * o `convidado`. Já `convidado`: atualiza papel e permissões e reenvia (o worker anula o link
   * anterior). `ativo`/`suspenso`: 409 `membro_existente`. Conta inativa: mesma resposta, sem
   * e-mail. A resposta não revela se a conta já existia: `usuarioId` e `nome` null, o e-mail
   * enviado. A linha da empresa fica travada: os convites da empresa entram em fila (ritmo).
   */
  async convidar(pedido: PedidoDeConvite): Promise<MembroDto> {
    const { ator, entrada } = pedido;
    const acesso = acessoDe(entrada);
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      await this.deps.equipe.travarEmpresaParaConvite(tx, ator.organizacaoId);
      const usuario = await this.usuarioDoConvite(tx, entrada);
      const chave = { organizacaoId: ator.organizacaoId, usuarioId: usuario.id };
      const membro = await this.gravarConvite(tx, { pedido, chave, acesso });
      if (usuario.ativo) await this.deps.outbox.publicar(tx, eventoDeConvite(chave, membro.id));
      return this.deps.mapper.paraDto({ ...membro, nome: null, email: entrada.email }, ator);
    });
  }

  /** D32 (b), (c), (f), (h): papel, extras e negadas de outro membro. Sem mudança: não grava. */
  async alterar(pedido: PedidoSobreMembro<EntradaAlterarMembro>): Promise<MembroDto> {
    const { ator } = pedido;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const atual = await this.travarAlvo(tx, pedido);
      const acesso = acessoNovo(atual, pedido.entrada);
      exigirListasDisjuntas(acesso);
      if (mesmoValor(acessoDe(atual), acesso)) return this.dtoComEmail(tx, atual, ator);
      await this.deps.regras.concessao.verificar({ ator, antes: acessoDe(atual), depois: acesso });
      await this.exigirAdminRestante(tx, ator, { antes: atual, depois: { ...atual, ...acesso } });
      const alteracao = { organizacaoId: ator.organizacaoId, id: atual.id, versao: atual.versao, acesso };
      if (!(await this.deps.equipe.alterarAcesso(tx, alteracao))) throw estadoAlterado();
      const depois = await this.reler(tx, ator, atual.id);
      const registro = { acao: 'equipe.alterar', vinculoId: atual.id, ...diferencaDoAcesso(atual, depois) };
      await this.auditar(tx, pedido, registro);
      return this.dtoComEmail(tx, depois, ator);
    });
  }

  /** D32 (d): `ativo` → `suspenso` e revoga as sessões do usuário nesta empresa. */
  async suspender(pedido: PedidoSobreMembro<{ readonly versao: number }>): Promise<MembroDto> {
    return this.transicionar(pedido, SUSPENDER);
  }

  /** D32 (e): `suspenso` → `ativo`. */
  async reativar(pedido: PedidoSobreMembro<{ readonly versao: number }>): Promise<MembroDto> {
    return this.transicionar(pedido, REATIVAR);
  }

  private async transicionar(
    pedido: PedidoSobreMembro<{ readonly versao: number }>,
    transicao: TransicaoDoMembro,
  ): Promise<MembroDto> {
    const { ator } = pedido;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const atual = await this.travarAlvo(tx, pedido);
      if (atual.status !== transicao.de) throw new ErroTransicao(ENTIDADE, transicao.acao, atual.status);
      await this.exigirAdminRestante(tx, ator, {
        antes: atual,
        depois: { ...atual, status: transicao.para },
      });
      const sessoes = await this.aplicarTransicao(tx, ator, { atual, transicao });
      const depois = await this.reler(tx, ator, atual.id);
      await this.auditar(tx, pedido, {
        acao: `equipe.${transicao.acao}`,
        vinculoId: atual.id,
        antes: { status: atual.status, versao: atual.versao },
        depois: { status: depois.status, versao: depois.versao, ...sessoes },
      });
      return this.deps.mapper.paraDto(depois, ator);
    });
  }

  /**
   * Trava os admins ativos (ordem fixa) e depois o vínculo: 404 se não é desta empresa, 422
   * `proprio_vinculo` se é o do próprio ator (o trigger recusaria com 42501), 409
   * `estado_alterado` se a versão difere da enviada.
   */
  private async travarAlvo(
    tx: Tx,
    pedido: PedidoSobreMembro<{ readonly versao: number }>,
  ): Promise<DadosDoMembro> {
    const { ator, id } = pedido;
    await this.deps.equipe.travarAdminsAtivos(tx, ator.organizacaoId);
    const atual = existente(await this.deps.equipe.travar(tx, { organizacaoId: ator.organizacaoId, id }));
    if (atual.usuarioId === ator.usuarioId) throw new ErroRegra('proprio_vinculo');
    if (atual.versao !== pedido.entrada.versao) throw estadoAlterado(atual.versao);
    return atual;
  }

  /** Regra do último admin (D32 (b)): os admins ativos já estão travados por `travarAlvo`. */
  private async exigirAdminRestante(tx: Tx, ator: Ator, mudanca: MudancaDoMembro): Promise<void> {
    const { antes, depois } = mudanca;
    await this.deps.regras.ultimoAdmin.verificar({
      tx,
      organizacaoId: ator.organizacaoId,
      vinculoId: antes.id,
      antes,
      depois,
    });
  }

  /** O UPDATE do status (409 `estado_alterado` se a linha mudou) e, ao suspender, as sessões. */
  private async aplicarTransicao(
    tx: Tx,
    ator: Ator,
    alvo: { readonly atual: DadosDoMembro; readonly transicao: TransicaoDoMembro },
  ): Promise<Readonly<Record<string, number>>> {
    const { atual, transicao } = alvo;
    const { organizacaoId } = ator;
    const mudanca = {
      organizacaoId,
      id: atual.id,
      versao: atual.versao,
      de: transicao.de,
      para: transicao.para,
    };
    if (!(await this.deps.equipe.mudarStatus(tx, mudanca))) throw estadoAlterado();
    return this.revogarSessoes(tx, { organizacaoId, usuarioId: atual.usuarioId }, transicao);
  }

  private async revogarSessoes(
    tx: Tx,
    chave: ChaveDoUsuarioNaEmpresa,
    transicao: TransicaoDoMembro,
  ): Promise<Readonly<Record<string, number>>> {
    if (!transicao.revogaSessoes) return {};
    return { sessoesRevogadas: await this.deps.sessoes.revogarDoUsuarioNaEmpresa(tx, chave) };
  }

  private async reler(tx: Tx, ator: Ator, id: string): Promise<DadosDoMembro> {
    return existente(await this.deps.equipe.obter(tx, { organizacaoId: ator.organizacaoId, id }));
  }

  /** Conta pelo e-mail; sem conta, cria a "zerada". Outro convite criou no meio: relê. */
  private async usuarioDoConvite(tx: Tx, entrada: EntradaConvidar): Promise<UsuarioDoEmail> {
    const { equipe } = this.deps;
    const achado = await equipe.usuarioPorEmail(tx, entrada.email);
    if (achado !== null) return achado;
    const id = novoUuidV7();
    if (await equipe.criarUsuarioConvidado(tx, { id, nome: entrada.nome, email: entrada.email })) {
      return { id, ativo: true };
    }
    const criadoNoMeio = await equipe.usuarioPorEmail(tx, entrada.email);
    if (criadoNoMeio === null) throw estadoAlterado();
    return criadoNoMeio;
  }

  /** Vínculo novo ou reenvio. Outro convite criou o vínculo no meio: relê e segue como reenvio. */
  private async gravarConvite(tx: Tx, convite: Convite): Promise<DadosDoMembro> {
    const { equipe } = this.deps;
    const vinculo = await equipe.travarDoUsuario(tx, convite.chave);
    if (vinculo !== null) return this.reenviarConvite(tx, convite, vinculo);
    const criado = await this.criarConvite(tx, convite);
    if (criado !== null) return criado;
    const criadoNoMeio = await equipe.travarDoUsuario(tx, convite.chave);
    if (criadoNoMeio === null) throw estadoAlterado();
    return this.reenviarConvite(tx, convite, criadoNoMeio);
  }

  /** Teto de concessão (D32 (k)) e ritmo (D32 (l)); `atual` é o vínculo reenviado, se houver. */
  private async exigirConvitePermitido(tx: Tx, convite: Convite, atual: DadosDoMembro | null): Promise<void> {
    const { ator } = convite.pedido;
    const antes = atual === null ? null : acessoDe(atual);
    await this.deps.regras.concessao.verificar({ ator, antes, depois: convite.acesso });
    const contexto = { tx, organizacaoId: ator.organizacaoId, reenvioDe: atual?.id ?? null };
    await this.deps.regras.ritmo.verificar(contexto);
  }

  /** null se o par (empresa, usuário) já tinha vínculo (corrida com outro convite). */
  private async criarConvite(tx: Tx, convite: Convite): Promise<DadosDoMembro | null> {
    const { pedido, chave, acesso } = convite;
    await this.exigirConvitePermitido(tx, convite, null);
    const id = novoUuidV7();
    if (!(await this.deps.equipe.criarVinculo(tx, { id, ...chave, ...acesso }))) return null;
    const membro = await this.reler(tx, pedido.ator, id);
    const depois = { usuarioId: chave.usuarioId, status: membro.status, ...acesso, versao: membro.versao };
    await this.auditar(tx, pedido, { acao: ACAO_CONVIDAR, vinculoId: id, depois });
    return membro;
  }

  /** Só `convidado` aceita novo convite; o papel e as permissões passam a ser os do corpo. */
  private async reenviarConvite(tx: Tx, convite: Convite, atual: DadosDoMembro): Promise<DadosDoMembro> {
    if (atual.status !== 'convidado') throw new ErroConflito('membro_existente');
    const { pedido, acesso } = convite;
    await this.exigirConvitePermitido(tx, convite, atual);
    const { organizacaoId } = pedido.ator;
    const alteracao = { organizacaoId, id: atual.id, versao: atual.versao, acesso };
    if (!(await this.deps.equipe.alterarAcesso(tx, alteracao))) throw estadoAlterado();
    const depois = await this.reler(tx, pedido.ator, atual.id);
    const registro = { acao: ACAO_REENVIAR, vinculoId: atual.id, ...diferencaDoAcesso(atual, depois) };
    await this.auditar(tx, pedido, registro);
    return depois;
  }

  /** O convidado não é legível pelo RLS de `usuarios`: o e-mail vem da função `equipe_emails_convidados`. */
  private async dtoComEmail(tx: Tx, membro: DadosDoMembro, ator: Ator): Promise<MembroDto> {
    const [comEmail] = await this.comEmailDosConvidados(tx, [membro]);
    return this.deps.mapper.paraDto(comEmail ?? membro, ator);
  }

  /** O e-mail dos convidados vem pela função `equipe_emails_convidados` (o RLS o esconde). */
  private async comEmailDosConvidados(tx: Tx, membros: readonly DadosDoMembro[]): Promise<DadosDoMembro[]> {
    const convidados = membros.filter((membro) => membro.status === 'convidado').map((membro) => membro.id);
    const emails = await this.deps.equipe.emailsDosConvidados(tx, convidados);
    return membros.map((membro) =>
      membro.status === 'convidado'
        ? { ...membro, nome: null, email: emails.get(membro.id) ?? null }
        : membro,
    );
  }

  private async auditar(
    tx: Tx,
    pedido: { readonly ator: Ator; readonly origem: OrigemRequisicao },
    registro: Registro,
  ): Promise<void> {
    const { ator, origem } = pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.vinculoId,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: registro.depois,
      origem,
    });
  }
}
