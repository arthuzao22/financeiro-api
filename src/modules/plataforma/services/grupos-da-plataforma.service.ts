import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra, ErroTransicao } from '../../../shared/errors/index.js';
import { Cursor, type Pagina } from '../../../shared/http/cursor.js';
import type { AdminDaPlataforma } from '../../../shared/http/leitor-de-admin.js';
import type { RetiradaDoModuloService } from '../../aprovacoes/services/retirada-do-modulo.service.js';
import type { GrupoDetalhadoDto, GrupoDto, GrupoMapper } from '../mappers/grupo.mapper.js';
import type {
  ContaDoGestor,
  DadosDoGrupo,
  EmpresaTravada,
  GruposRepository,
} from '../repositories/grupos.repository.js';
import type { EntradaCriarGrupo } from '../validators/criar-grupo.validator.js';
import type { EntradaIncluirEmpresa } from '../validators/incluir-empresa.validator.js';
import type { EntradaListarGrupos } from '../validators/listar-grupos.validator.js';
import type { EntradaNomearGestor } from '../validators/nomear-gestor.validator.js';
import type { PedidoDaPlataforma } from './planos.service.js';

/**
 * P-16 (S2.6, D39 3): encerra a assinatura própria da empresa que entra num grupo com assinatura
 * vigente ou agendada, na mesma transação (implementado pelo service do módulo `assinaturas`).
 */
export interface EncerradorDeAssinaturasPorGrupo {
  encerrarPorEntradaNoGrupo(
    tx: Tx,
    pedido: PedidoDaPlataforma<unknown>,
    alvo: { readonly grupoId: string; readonly organizacaoIds: readonly string[] },
  ): Promise<void>;
}

export interface DependenciasGruposDaPlataforma {
  readonly banco: Banco;
  readonly grupos: GruposRepository;
  readonly mapper: GrupoMapper;
  readonly auditor: Auditor;
  readonly assinaturas: EncerradorDeAssinaturasPorGrupo;
  readonly retirada: Pick<RetiradaDoModuloService, 'protegendo'>;
}

/** Ação sobre um grupo (`:id`). */
export interface PedidoSobreGrupo<E> extends PedidoDaPlataforma<E> {
  readonly id: string;
}

interface Registro {
  readonly acao: string;
  readonly grupoId: string;
  readonly depois: Readonly<Record<string, DadoAuditado>>;
}

const ENTIDADE = 'grupo_economico';
const ACAO_CRIADO = 'plataforma.grupo.criado';
const ACAO_EMPRESA_INCLUIDA = 'plataforma.grupo.empresa_incluida';
const ACAO_EMPRESA_RETIRADA = 'plataforma.grupo.empresa_retirada';
const ACAO_GESTOR_NOMEADO = 'plataforma.grupo.gestor_nomeado';
const ACAO_GESTOR_DESTITUIDO = 'plataforma.grupo.gestor_destituido';

function grupoExistente(dados: DadosDoGrupo | null): DadosDoGrupo {
  if (dados === null) throw new ErroNaoEncontrado('Grupo');
  return dados;
}

/** Só empresa `ativa` e sem grupo entra num grupo (como titular ou incluída). */
function empresaLivre(empresa: EmpresaTravada | null): EmpresaTravada {
  if (empresa === null) throw new ErroNaoEncontrado('Organização');
  if (empresa.status !== 'ativa') throw new ErroConflito('organizacao_nao_ativa', { status: empresa.status });
  if (empresa.grupoId !== null) throw new ErroConflito('empresa_em_outro_grupo');
  return empresa;
}

/** Nomear gestor: conta que existe (422 `usuario_inexistente`) e está ativa (422 `usuario_inativo`). */
function contaAtiva(conta: ContaDoGestor | null): ContaDoGestor {
  if (conta === null) throw new ErroRegra('usuario_inexistente');
  if (!conta.ativo) throw new ErroRegra('usuario_inativo');
  return conta;
}

/**
 * Grupos econômicos da plataforma (`docs/03` S2.4b, D17, D36 k). Uma transação `comAdmin` por
 * ação; auditoria `plataforma.grupo.*` sem empresa (`organizacao_id` nulo) e com os ids em
 * `depois`, na mesma transação. Ordem fixa de trava: grupo, depois empresa. Ao incluir, a P-16
 * (S2.6) encerra a assinatura própria da empresa; retirar não reabre nada. As duas trocam na hora a
 * assinatura que cobre a empresa: se ela perde `aprovacoes` com título aguardando, 409
 * `titulos_aguardando_aprovacao` (D64), com a trava do módulo antes das outras.
 */
export class GruposDaPlataformaService {
  constructor(private readonly deps: DependenciasGruposDaPlataforma) {}

  /** Todos os grupos, mais recentes primeiro, por cursor. */
  async listar(admin: AdminDaPlataforma, entrada: EntradaListarGrupos): Promise<Pagina<GrupoDto>> {
    const apos = entrada.cursor === undefined ? null : Cursor.decodificar(entrada.cursor);
    const consulta = { quantos: entrada.limite + 1, apos };
    const linhas = await this.deps.banco.comAdmin(admin, async (tx) => this.deps.grupos.listar(tx, consulta));
    const pagina = linhas.slice(0, entrada.limite);
    const ultimo = pagina.at(-1);
    const temMais = linhas.length > entrada.limite && ultimo !== undefined;
    return {
      itens: pagina.map((dados) => this.deps.mapper.paraDto(dados)),
      proximoCursor: temMais ? Cursor.codificar({ criadoEm: ultimo.criadoEm, id: ultimo.id }) : null,
    };
  }

  /** O grupo com as empresas e os gestores. */
  async obter(admin: AdminDaPlataforma, id: string): Promise<GrupoDetalhadoDto> {
    return this.deps.banco.comAdmin(admin, async (tx) => this.detalhado(tx, id));
  }

  /**
   * O grupo nasce `ativo` com a titular dentro (o `grupo_id` dela é gravado na mesma transação; a
   * FK da titular é conferida no COMMIT). Titular fora de `ativa`: 409 `organizacao_nao_ativa`;
   * já num grupo: 409 `empresa_em_outro_grupo`.
   */
  async criar(pedido: PedidoDaPlataforma<EntradaCriarGrupo>): Promise<GrupoDetalhadoDto> {
    const { admin, entrada } = pedido;
    return this.deps.banco.comAdmin(admin, async (tx) => {
      const { grupos } = this.deps;
      const titular = empresaLivre(await grupos.travarEmpresa(tx, entrada.titularOrganizacaoId));
      const id = novoUuidV7();
      await grupos.criar(tx, { id, nome: entrada.nome, titularOrganizacaoId: titular.id });
      await grupos.definirGrupoDaEmpresa(tx, { organizacaoId: titular.id, grupoId: id });
      const depois = { nome: entrada.nome, titularOrganizacaoId: titular.id, status: 'ativo' };
      await this.auditar(tx, pedido, { acao: ACAO_CRIADO, grupoId: id, depois });
      return this.detalhado(tx, id);
    });
  }

  /**
   * Só empresa `ativa` e sem grupo; grupo inativo: 409 `grupo_inativo`. Grupo com assinatura
   * vigente ou agendada: a própria da empresa fecha no fim do mês pago (P-16); própria agendada
   * depois disso → 409 `assinatura_propria_agendada`.
   */
  async incluirEmpresa(pedido: PedidoSobreGrupo<EntradaIncluirEmpresa>): Promise<GrupoDetalhadoDto> {
    const { admin, id, entrada } = pedido;
    return this.deps.banco.comAdmin(admin, async (tx) => {
      const incluir = async (): Promise<void> => this.incluir(tx, pedido);
      await this.deps.retirada.protegendo(tx, { tipo: 'empresa', id: entrada.organizacaoId }, incluir);
      return this.detalhado(tx, id);
    });
  }

  private async incluir(tx: Tx, pedido: PedidoSobreGrupo<EntradaIncluirEmpresa>): Promise<void> {
    const { id, entrada } = pedido;
    const { grupos } = this.deps;
    await this.travarGrupoAtivo(tx, id);
    const empresa = empresaLivre(await grupos.travarEmpresa(tx, entrada.organizacaoId));
    await grupos.definirGrupoDaEmpresa(tx, { organizacaoId: empresa.id, grupoId: id });
    await this.deps.assinaturas.encerrarPorEntradaNoGrupo(tx, pedido, {
      grupoId: id,
      organizacaoIds: [empresa.id],
    });
    await this.auditar(tx, pedido, {
      acao: ACAO_EMPRESA_INCLUIDA,
      grupoId: id,
      depois: { organizacaoId: empresa.id },
    });
  }

  /** Empresa fora deste grupo: 404. A titular não sai: 409 `titular_do_grupo`. */
  async retirarEmpresa(
    pedido: PedidoSobreGrupo<{ readonly organizacaoId: string }>,
  ): Promise<GrupoDetalhadoDto> {
    const { admin, id, entrada } = pedido;
    return this.deps.banco.comAdmin(admin, async (tx) => {
      const retirar = async (): Promise<void> => this.retirar(tx, pedido);
      await this.deps.retirada.protegendo(tx, { tipo: 'empresa', id: entrada.organizacaoId }, retirar);
      return this.detalhado(tx, id);
    });
  }

  private async retirar(tx: Tx, pedido: PedidoSobreGrupo<{ readonly organizacaoId: string }>): Promise<void> {
    const { id, entrada } = pedido;
    const { grupos } = this.deps;
    const grupo = grupoExistente(await grupos.travar(tx, id));
    const empresa = await grupos.travarEmpresa(tx, entrada.organizacaoId);
    if (empresa?.grupoId !== id) throw new ErroNaoEncontrado('Organização');
    if (grupo.titularOrganizacaoId === empresa.id) throw new ErroConflito('titular_do_grupo');
    await grupos.definirGrupoDaEmpresa(tx, { organizacaoId: empresa.id, grupoId: null });
    await this.auditar(tx, pedido, {
      acao: ACAO_EMPRESA_RETIRADA,
      grupoId: id,
      depois: { organizacaoId: empresa.id },
    });
  }

  /**
   * Vínculo `gestor_grupo` ativo de uma conta existente e ativa, achada pelo e-mail. Já gestor
   * ativo: 409 `gestor_existente`. Destituído antes: volta a `ativo` (o mesmo vínculo).
   */
  async nomearGestor(pedido: PedidoSobreGrupo<EntradaNomearGestor>): Promise<GrupoDetalhadoDto> {
    const { admin, id, entrada } = pedido;
    return this.deps.banco.comAdmin(admin, async (tx) => {
      await this.travarGrupoAtivo(tx, id);
      const conta = contaAtiva(await this.deps.grupos.contaPorEmail(tx, entrada.email));
      const vinculoId = await this.gravarGestor(tx, { grupoId: id, usuarioId: conta.id });
      const depois = { usuarioId: conta.id, vinculoId };
      await this.auditar(tx, pedido, { acao: ACAO_GESTOR_NOMEADO, grupoId: id, depois });
      return this.detalhado(tx, id);
    });
  }

  /**
   * Sem DELETE (o GRANT não tem): o vínculo passa a `suspenso`. Nunca foi gestor: 404; já
   * destituído: 409 `transicao_invalida`.
   */
  async destituirGestor(
    pedido: PedidoSobreGrupo<{ readonly usuarioId: string }>,
  ): Promise<GrupoDetalhadoDto> {
    const { admin, id, entrada } = pedido;
    return this.deps.banco.comAdmin(admin, async (tx) => {
      const { grupos } = this.deps;
      grupoExistente(await grupos.travar(tx, id));
      const vinculo = await grupos.travarGestor(tx, { grupoId: id, usuarioId: entrada.usuarioId });
      if (vinculo === null) throw new ErroNaoEncontrado('Gestor');
      if (vinculo.status !== 'ativo') throw new ErroTransicao('gestor_grupo', 'destituir', vinculo.status);
      if (!(await grupos.mudarStatusDoGestor(tx, { id: vinculo.id, de: 'ativo', para: 'suspenso' }))) {
        throw new ErroConflito('estado_alterado');
      }
      const depois = { usuarioId: entrada.usuarioId, vinculoId: vinculo.id };
      await this.auditar(tx, pedido, { acao: ACAO_GESTOR_DESTITUIDO, grupoId: id, depois });
      return this.detalhado(tx, id);
    });
  }

  /** Cria o vínculo ou reativa o destituído; devolve o id do vínculo. */
  private async gravarGestor(
    tx: Tx,
    chave: { readonly grupoId: string; readonly usuarioId: string },
  ): Promise<string> {
    const { grupos } = this.deps;
    const vinculo = await grupos.travarGestor(tx, chave);
    if (vinculo?.status === 'ativo') throw new ErroConflito('gestor_existente');
    if (vinculo !== null) {
      if (!(await grupos.mudarStatusDoGestor(tx, { id: vinculo.id, de: 'suspenso', para: 'ativo' }))) {
        throw new ErroConflito('estado_alterado');
      }
      return vinculo.id;
    }
    const id = novoUuidV7();
    if (!(await grupos.criarGestor(tx, { id, ...chave }))) throw new ErroConflito('gestor_existente');
    return id;
  }

  /** Trava o grupo: 404 se não existe, 409 `grupo_inativo` se foi dissolvido. */
  private async travarGrupoAtivo(tx: Tx, id: string): Promise<DadosDoGrupo> {
    const grupo = grupoExistente(await this.deps.grupos.travar(tx, id));
    if (grupo.status !== 'ativo') throw new ErroConflito('grupo_inativo');
    return grupo;
  }

  private async detalhado(tx: Tx, id: string): Promise<GrupoDetalhadoDto> {
    const { grupos } = this.deps;
    const grupo = grupoExistente(await grupos.obter(tx, id));
    const empresas = await grupos.empresas(tx, id);
    const gestores = await grupos.gestores(tx, id);
    return this.deps.mapper.paraDetalhado({ grupo, empresas, gestores });
  }

  private async auditar(tx: Tx, pedido: PedidoDaPlataforma<unknown>, registro: Registro): Promise<void> {
    await this.deps.auditor.registrar(tx, {
      organizacaoId: null,
      usuarioId: pedido.admin.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.grupoId,
      depois: { grupoId: registro.grupoId, ...registro.depois },
      origem: pedido.origem,
    });
  }
}
