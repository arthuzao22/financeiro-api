import { ModulosDoPlano, type DiferencaDeModulos } from '../../../domain/planos/modulos-do-plano.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Auditor, DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { ErroConflito, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { AdminDaPlataforma } from '../../../shared/http/leitor-de-admin.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { RetiradaDoModuloService } from '../../aprovacoes/services/retirada-do-modulo.service.js';
import type { PlanoDto, PlanoMapper } from '../mappers/plano.mapper.js';
import type { DadosDoPlano, FiltroDePlanos, PlanosRepository } from '../repositories/planos.repository.js';
import type { EntradaCriarPlano } from '../validators/criar-plano.validator.js';
import type { EntradaEditarPlano } from '../validators/editar-plano.validator.js';

export interface DependenciasPlanos {
  readonly banco: Banco;
  readonly planos: PlanosRepository;
  readonly retirada: Pick<RetiradaDoModuloService, 'protegendo'>;
  readonly mapper: PlanoMapper;
  readonly auditor: Auditor;
}

/** Uma ação do admin da plataforma, com a origem para a auditoria. */
export interface PedidoDaPlataforma<E> {
  readonly admin: AdminDaPlataforma;
  readonly entrada: E;
  readonly origem: OrigemRequisicao;
}

/** Ação sobre um plano (`:id`). */
export interface PedidoSobrePlano<E> extends PedidoDaPlataforma<E> {
  readonly id: string;
}

/** O que o PATCH pode mudar, já combinado com o gravado. */
interface EstadoDoPlano {
  readonly nome: string;
  readonly mensalidade: Dinheiro;
  readonly ativo: boolean;
  readonly modulos: ModulosDoPlano;
}

interface Registro {
  readonly acao: string;
  readonly planoId: string;
  readonly antes?: Readonly<Record<string, DadoAuditado>>;
  readonly depois: Readonly<Record<string, DadoAuditado>>;
}

/** Uma alteração com mudança real: o gravado, o novo e os módulos que mudam. */
interface Alteracao {
  readonly atual: DadosDoPlano;
  readonly novo: EstadoDoPlano;
  readonly diferenca: DiferencaDeModulos;
}

const ENTIDADE = 'plano';
const ACAO_CRIADO = 'plataforma.plano.criado';
const ACAO_ALTERADO = 'plataforma.plano.alterado';
const ACAO_MODULO_RETIRADO = 'plataforma.plano.modulo_retirado';

const estadoAlterado = (versao?: number): ErroConflito =>
  new ErroConflito('estado_alterado', versao === undefined ? {} : { versao });

function existente(dados: DadosDoPlano | null): DadosDoPlano {
  if (dados === null) throw new ErroNaoEncontrado('Plano');
  return dados;
}

/** O que veio no PATCH substitui o gravado; o resto fica. */
function estadoNovo(atual: DadosDoPlano, entrada: EntradaEditarPlano): EstadoDoPlano {
  return {
    nome: entrada.nome ?? atual.nome,
    mensalidade: entrada.mensalidade ?? atual.mensalidade,
    ativo: entrada.ativo ?? atual.ativo,
    modulos: entrada.modulos === undefined ? atual.modulos : ModulosDoPlano.de(entrada.modulos),
  };
}

/** Decidido só pela entrada: a trava do módulo vem antes de qualquer leitura do plano. */
function podeRetirarAprovacoes({ modulos }: EntradaEditarPlano): boolean {
  return modulos !== undefined && !modulos.includes('aprovacoes');
}

function mesmoEstado(a: EstadoDoPlano, b: EstadoDoPlano): boolean {
  return (
    a.nome === b.nome &&
    a.mensalidade.igual(b.mensalidade) &&
    a.ativo === b.ativo &&
    a.modulos.igual(b.modulos)
  );
}

/** O retrato que a auditoria guarda (nome, mensalidade, ativo, módulos e a versão). */
function retrato(estado: EstadoDoPlano, versao: number): Readonly<Record<string, DadoAuditado>> {
  return {
    nome: estado.nome,
    mensalidade: estado.mensalidade.paraDecimal(),
    ativo: estado.ativo,
    modulos: estado.modulos.listar(),
    versao,
  };
}

/**
 * Planos da plataforma (`docs/03` S2.3, D35). Uma transação `comAdmin` por ação; auditoria
 * `plataforma.plano.*` sem empresa (`organizacaoId: null`), na mesma transação. `ativo=false` não
 * mexe nas assinaturas (só impede assinaturas novas, S2.6).
 */
export class PlanosService {
  constructor(private readonly deps: DependenciasPlanos) {}

  /** Todos (ou só ativos/inativos), por código. */
  async listar(admin: AdminDaPlataforma, filtro: FiltroDePlanos): Promise<PlanoDto[]> {
    const planos = await this.deps.banco.comAdmin(admin, async (tx) => this.deps.planos.listar(tx, filtro));
    return planos.map((plano) => this.deps.mapper.paraDto(plano));
  }

  async obter(admin: AdminDaPlataforma, id: string): Promise<PlanoDto> {
    const plano = await this.deps.banco.comAdmin(admin, async (tx) => this.deps.planos.obter(tx, id));
    return this.deps.mapper.paraDto(existente(plano));
  }

  /** Código repetido → 409 `plano_codigo_existente`. */
  async criar(pedido: PedidoDaPlataforma<EntradaCriarPlano>): Promise<PlanoDto> {
    const { admin, entrada } = pedido;
    return this.deps.banco.comAdmin(admin, async (tx) => {
      const id = novoUuidV7();
      const modulos = ModulosDoPlano.de(entrada.modulos).listar();
      const novo = {
        id,
        codigo: entrada.codigo,
        nome: entrada.nome,
        mensalidade: entrada.mensalidade,
        modulos,
      };
      if (!(await this.deps.planos.criar(tx, novo))) {
        throw new ErroConflito('plano_codigo_existente', { codigo: entrada.codigo });
      }
      const criado = existente(await this.deps.planos.obter(tx, id));
      const depois = { codigo: criado.codigo, ...retrato(criado, criado.versao) };
      await this.auditar(tx, pedido, { acao: ACAO_CRIADO, planoId: id, depois });
      return this.deps.mapper.paraDto(criado);
    });
  }

  /**
   * Trava otimista pela `versao`; sem mudança real devolve o atual sem gravar nem auditar. Retirar
   * módulo de plano com assinatura vigente exige `confirmarImpacto: true` (409
   * `plano_com_assinaturas`). Retirar `aprovacoes` de empresa com solicitação de aprovação pendente: 409
   * `titulos_aguardando_aprovacao`, mesmo confirmado (D64). Qualquer mudança soma 1 à versão.
   */
  async editar(pedido: PedidoSobrePlano<EntradaEditarPlano>): Promise<PlanoDto> {
    const { admin, id, entrada } = pedido;
    return this.deps.banco.comAdmin(admin, async (tx) => {
      const alterar = async (): Promise<PlanoDto> => this.alterar(tx, pedido);
      if (!podeRetirarAprovacoes(entrada)) return alterar();
      return this.deps.retirada.protegendo(tx, { tipo: 'plano', id }, alterar);
    });
  }

  private async alterar(tx: Tx, pedido: PedidoSobrePlano<EntradaEditarPlano>): Promise<PlanoDto> {
    const { id, entrada } = pedido;
    const atual = existente(await this.deps.planos.obter(tx, id));
    if (atual.versao !== entrada.versao) throw estadoAlterado(atual.versao);
    const novo = estadoNovo(atual, entrada);
    if (mesmoEstado(atual, novo)) return this.deps.mapper.paraDto(atual);
    const alteracao = { atual, novo, diferenca: atual.modulos.diferencaPara(novo.modulos) };
    await this.travarPelaVersao(tx, alteracao);
    const vigentes = await this.exigirConfirmacao(tx, pedido, alteracao.diferenca);
    const depois = await this.trocarModulos(tx, alteracao);
    await this.auditarAlteracao(tx, pedido, { alteracao, depois, vigentes });
    return this.deps.mapper.paraDto(depois);
  }

  /**
   * Quantas assinaturas vigentes a retirada afeta (0 sem retirada); sem confirmação, 409. Roda depois
   * do UPDATE do plano (linha travada); o 409 desfaz a transação inteira.
   */
  private async exigirConfirmacao(
    tx: Tx,
    pedido: PedidoSobrePlano<EntradaEditarPlano>,
    diferenca: DiferencaDeModulos,
  ): Promise<number> {
    if (diferenca.retirados.length === 0) return 0;
    const vigentes = await this.deps.planos.contarAssinaturasVigentes(tx, pedido.id);
    if (vigentes > 0 && pedido.entrada.confirmarImpacto !== true) {
      throw new ErroConflito('plano_com_assinaturas', { assinaturasVigentes: vigentes });
    }
    return vigentes;
  }

  /** UPDATE com a versão lida, que trava a linha do plano (0 linhas → 409 com a versão atual). */
  private async travarPelaVersao(tx: Tx, alteracao: Alteracao): Promise<void> {
    const { atual, novo } = alteracao;
    const { planos } = this.deps;
    const mudanca = {
      id: atual.id,
      versao: atual.versao,
      nome: novo.nome,
      mensalidade: novo.mensalidade,
      ativo: novo.ativo,
    };
    if (!(await planos.alterar(tx, mudanca))) {
      throw estadoAlterado((await planos.obter(tx, atual.id))?.versao);
    }
  }

  /** Retira e inclui os módulos (linha do plano já travada) e relê o plano gravado. */
  private async trocarModulos(tx: Tx, alteracao: Alteracao): Promise<DadosDoPlano> {
    const { atual, diferenca } = alteracao;
    const { planos } = this.deps;
    await planos.trocarModulos(tx, {
      planoId: atual.id,
      retirar: diferenca.retirados,
      incluir: diferenca.incluidos,
    });
    return existente(await planos.obter(tx, atual.id));
  }

  private async auditarAlteracao(
    tx: Tx,
    pedido: PedidoSobrePlano<EntradaEditarPlano>,
    feito: { readonly alteracao: Alteracao; readonly depois: DadosDoPlano; readonly vigentes: number },
  ): Promise<void> {
    const { alteracao, depois, vigentes } = feito;
    const { atual, diferenca } = alteracao;
    await this.auditar(tx, pedido, {
      acao: ACAO_ALTERADO,
      planoId: atual.id,
      antes: retrato(atual, atual.versao),
      depois: retrato(depois, depois.versao),
    });
    if (diferenca.retirados.length === 0) return;
    await this.auditar(tx, pedido, {
      acao: ACAO_MODULO_RETIRADO,
      planoId: atual.id,
      depois: { retirados: diferenca.retirados, assinaturasVigentes: vigentes, versao: depois.versao },
    });
  }

  private async auditar(tx: Tx, pedido: PedidoDaPlataforma<unknown>, registro: Registro): Promise<void> {
    await this.deps.auditor.registrar(tx, {
      organizacaoId: null,
      usuarioId: pedido.admin.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.planoId,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: registro.depois,
      origem: pedido.origem,
    });
  }
}
