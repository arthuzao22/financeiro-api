import { ArvoreDeCategorias } from '../../../domain/plano-de-contas/arvore-de-categorias.js';
import type { ConferenciaDaCategoria } from '../../../domain/plano-de-contas/categoria/conferencia-da-categoria.js';
import type { LinhaParaConferir } from '../../../domain/plano-de-contas/categoria/regra-da-categoria.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra, ErroTransicao } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { AlcanceDasRegrasService } from '../../aprovacoes/services/alcance-das-regras.service.js';
import type { CategoriaDto, CategoriaMapper } from '../mappers/categoria.mapper.js';
import type {
  CamposDaCategoria,
  CategoriasRepository,
  DadosDaCategoria,
} from '../repositories/categorias.repository.js';
import type { LinhasDreRepository } from '../repositories/linhas-dre.repository.js';
import type { EntradaAlterarCategoria } from '../validators/alterar-categoria.validator.js';
import type { EntradaAtribuirFuncao } from '../validators/atribuir-funcao.validator.js';
import type { EntradaCriarCategoria } from '../validators/criar-categoria.validator.js';
import type { EntradaListarCategorias } from '../validators/listar-categorias.validator.js';
import type { EntradaMoverCategoria } from '../validators/mover-categoria.validator.js';
import { traduzindoConflitos } from './conflitos-do-plano.js';
import {
  camposMudadosDaCategoria,
  retratoDaCategoria,
  retratoDosCampos,
  type Retrato,
} from './retratos-do-plano.js';

export interface DependenciasCategorias {
  readonly banco: Banco;
  readonly categorias: CategoriasRepository;
  readonly linhas: LinhasDreRepository;
  readonly conferencia: ConferenciaDaCategoria;
  readonly alcance: Pick<AlcanceDasRegrasService, 'conferirMudanca'>;
  readonly mapper: CategoriaMapper;
  readonly auditor: Auditor;
}

interface Versionada {
  readonly versao: number;
}

/** Quem pede e de onde (para a auditoria). */
interface Pedido {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
}

export interface PedidoDeCriacaoDeCategoria extends Pedido {
  readonly entrada: EntradaCriarCategoria;
}

/** Ação sobre uma categoria (`:id`), sempre com a versão lida pelo cliente. */
export interface PedidoSobreCategoria<E extends Versionada> extends Pedido {
  readonly id: string;
  readonly entrada: E;
}

/** O plano da empresa lido sob a trava da árvore. */
interface PlanoLido {
  readonly arvore: ArvoreDeCategorias<DadosDaCategoria>;
  readonly linhas: ReadonlyMap<string, LinhaParaConferir>;
}

/**
 * Uma escrita sobre uma categoria existente: dos campos atuais e da entrada, os campos como
 * ficarão. `partida` é a situação exigida antes (ativar e desativar).
 */
interface EscritaDaCategoria<E> {
  readonly acao: 'alterar' | 'mover' | 'desativar' | 'ativar';
  readonly partida?: boolean;
  propor(atual: CamposDaCategoria, entrada: E): CamposDaCategoria;
}

const ALTERAR: EscritaDaCategoria<EntradaAlterarCategoria> = {
  acao: 'alterar',
  propor: (atual, entrada) => ({
    ...atual,
    codigo: entrada.codigo ?? atual.codigo,
    nome: entrada.nome ?? atual.nome,
    natureza: entrada.natureza ?? atual.natureza,
    analitica: entrada.analitica ?? atual.analitica,
    linhaDreId: entrada.linhaDreId === undefined ? atual.linhaDreId : entrada.linhaDreId,
  }),
};

const MOVER: EscritaDaCategoria<EntradaMoverCategoria> = {
  acao: 'mover',
  propor: (atual, entrada) => ({ ...atual, paiId: entrada.paiId }),
};

const DESATIVAR: EscritaDaCategoria<Versionada> = {
  acao: 'desativar',
  partida: true,
  propor: (atual) => ({ ...atual, ativo: false }),
};

const ATIVAR: EscritaDaCategoria<Versionada> = {
  acao: 'ativar',
  partida: false,
  propor: (atual) => ({ ...atual, ativo: true }),
};

/** D56: os campos que não mudam enquanto a categoria estiver no rateio de título não cancelado. */
const CAMPOS_PRESOS_AO_USO: readonly (keyof CamposDaCategoria)[] = ['natureza', 'analitica'];

/** A categoria como está e como ficará. */
interface MudancaProposta {
  readonly atual: DadosDaCategoria;
  readonly proposta: CamposDaCategoria;
}

interface MudancaDePai {
  readonly atual: DadosDaCategoria;
  readonly antes: ArvoreDeCategorias<DadosDaCategoria>;
  readonly depois: ArvoreDeCategorias<DadosDaCategoria>;
}

/** Nome da entidade na auditoria e da máquina no erro de transição. */
const ENTIDADE = 'categoria';

interface Registro {
  readonly acao: string;
  readonly categoriaId: string;
  readonly antes?: Retrato;
  readonly depois: Retrato;
}

const estadoAlterado = (versao?: number): ErroConflito =>
  new ErroConflito('estado_alterado', versao === undefined ? {} : { versao });

/** A categoria do `:id` na versão lida: 404 se não é desta empresa, 409 se a versão difere. */
function alvoNaVersao(
  arvore: ArvoreDeCategorias<DadosDaCategoria>,
  pedido: PedidoSobreCategoria<Versionada>,
): DadosDaCategoria {
  const atual = arvore.no(pedido.id);
  if (atual === undefined) throw new ErroNaoEncontrado('Categoria');
  if (atual.versao !== pedido.entrada.versao) throw estadoAlterado(atual.versao);
  return atual;
}

function conferirPartida(atual: DadosDaCategoria, escrita: EscritaDaCategoria<never>): void {
  if (escrita.partida === undefined || atual.ativo === escrita.partida) return;
  throw new ErroTransicao(ENTIDADE, escrita.acao, atual.ativo ? 'ativa' : 'inativa');
}

/**
 * Plano de contas da empresa (S3.5, D43, D47). Uma transação `comTenant` por ação. Toda escrita pega
 * primeiro a trava da árvore da empresa (a mesma dos gatilhos e da cópia do modelo), lê a árvore e
 * as linhas da DRE e confere a categoria como ficará (`ConferenciaDaCategoria`, 422); o gatilho
 * `categorias_conferir` e os CHECKs ficam como rede de segurança. Ordem: alvo (404) → versão (409) →
 * situação (409) → sem mudança devolve → uso em título (422, D56) → regras (422) → código (409) →
 * grava → audita (RN-18).
 */
export class CategoriasService {
  constructor(private readonly deps: DependenciasCategorias) {}

  /** A árvore inteira em pré-ordem, com o nível; o filtro de situação vem depois do cálculo. */
  async listar(ator: Ator, entrada: EntradaListarCategorias): Promise<CategoriaDto[]> {
    const categorias = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.categorias.listarDaEmpresa(tx, ator.organizacaoId),
    );
    const { ativo } = entrada;
    return ArvoreDeCategorias.de(categorias)
      .emPreOrdem()
      .filter(({ no }) => ativo === undefined || no.ativo === ativo)
      .map(({ no, nivel }) => this.deps.mapper.paraDto(no, nivel, ator));
  }

  /** Nasce ativa e sem função. */
  async criar(pedido: PedidoDeCriacaoDeCategoria): Promise<CategoriaDto> {
    return traduzindoConflitos(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.criarNa(tx, pedido)),
    );
  }

  async alterar(pedido: PedidoSobreCategoria<EntradaAlterarCategoria>): Promise<CategoriaDto> {
    return this.escrever(pedido, ALTERAR);
  }

  async mover(pedido: PedidoSobreCategoria<EntradaMoverCategoria>): Promise<CategoriaDto> {
    return this.escrever(pedido, MOVER);
  }

  async desativar(pedido: PedidoSobreCategoria<Versionada>): Promise<CategoriaDto> {
    return this.escrever(pedido, DESATIVAR);
  }

  async ativar(pedido: PedidoSobreCategoria<Versionada>): Promise<CategoriaDto> {
    return this.escrever(pedido, ATIVAR);
  }

  /**
   * D47 (b): leva a função da categoria que a tinha para a do `:id`, na mesma transação (primeiro
   * tira da anterior: `categorias_funcao_uk` não é adiável). A mesma função: devolve sem gravar.
   */
  async atribuirFuncao(pedido: PedidoSobreCategoria<EntradaAtribuirFuncao>): Promise<CategoriaDto> {
    return traduzindoConflitos(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.atribuirNa(tx, pedido)),
    );
  }

  private async criarNa(tx: Tx, pedido: PedidoDeCriacaoDeCategoria): Promise<CategoriaDto> {
    const { ator, entrada } = pedido;
    const plano = await this.lerPlano(tx, ator);
    const proposta = { ...entrada, id: novoUuidV7(), ativo: true, funcao: null, versao: 1 };
    const arvore = this.conferir(plano, proposta);
    const nova = { organizacaoId: ator.organizacaoId, id: proposta.id, campos: proposta };
    const criada = await this.deps.categorias.criar(tx, nova);
    await this.auditar(tx, pedido, {
      acao: 'categoria.criar',
      categoriaId: criada.id,
      depois: retratoDaCategoria(criada),
    });
    return this.paraDto(arvore, criada, ator);
  }

  private async escrever<E extends Versionada>(
    pedido: PedidoSobreCategoria<E>,
    escrita: EscritaDaCategoria<E>,
  ): Promise<CategoriaDto> {
    return traduzindoConflitos(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.escreverNa(tx, pedido, escrita)),
    );
  }

  private async escreverNa<E extends Versionada>(
    tx: Tx,
    pedido: PedidoSobreCategoria<E>,
    escrita: EscritaDaCategoria<E>,
  ): Promise<CategoriaDto> {
    const { ator } = pedido;
    const plano = await this.lerPlano(tx, ator);
    const atual = alvoNaVersao(plano.arvore, pedido);
    conferirPartida(atual, escrita);
    const proposta = { ...atual, ...escrita.propor(atual, pedido.entrada) };
    const mudados = camposMudadosDaCategoria(atual, proposta);
    if (mudados.length === 0) return this.paraDto(plano.arvore, atual, ator);
    await this.conferirUso(tx, ator, { atual, proposta });
    const arvore = this.conferir(plano, proposta);
    await this.conferirAlcance(tx, ator, { atual, antes: plano.arvore, depois: arvore });
    const alteracao = { organizacaoId: ator.organizacaoId, id: atual.id, versao: atual.versao };
    const gravada = await this.deps.categorias.atualizar(tx, { ...alteracao, campos: proposta });
    if (gravada === null) throw estadoAlterado();
    await this.auditar(tx, pedido, {
      acao: `${ENTIDADE}.${escrita.acao}`,
      categoriaId: atual.id,
      antes: retratoDosCampos(atual, mudados),
      depois: retratoDosCampos(gravada, mudados),
    });
    return this.paraDto(arvore, gravada, ator);
  }

  private async atribuirNa(
    tx: Tx,
    pedido: PedidoSobreCategoria<EntradaAtribuirFuncao>,
  ): Promise<CategoriaDto> {
    const { ator } = pedido;
    const { funcao } = pedido.entrada;
    const plano = await this.lerPlano(tx, ator);
    const atual = alvoNaVersao(plano.arvore, pedido);
    if (atual.funcao === funcao) return this.paraDto(plano.arvore, atual, ator);
    if (atual.funcao !== null) throw new ErroRegra('categoria_com_outra_funcao');
    this.conferir(plano, { ...atual, funcao });
    const anterior = plano.arvore.comFuncao(funcao);
    if (anterior !== undefined) await this.retirarFuncao(tx, pedido, anterior);
    const mudanca = { organizacaoId: ator.organizacaoId, id: atual.id, versao: atual.versao, funcao };
    const gravada = await this.deps.categorias.mudarFuncao(tx, mudanca);
    if (gravada === null) throw estadoAlterado();
    await this.auditar(tx, pedido, {
      acao: 'categoria.atribuir_funcao',
      categoriaId: atual.id,
      antes: { funcao: atual.funcao, versao: atual.versao },
      depois: { funcao, versao: gravada.versao, retiradaDe: anterior?.id ?? null },
    });
    return this.paraDto(plano.arvore, gravada, ator);
  }

  /** Tira a função da categoria que a tinha (auditado nela, apontando a que recebe). */
  private async retirarFuncao(
    tx: Tx,
    pedido: PedidoSobreCategoria<EntradaAtribuirFuncao>,
    anterior: DadosDaCategoria,
  ): Promise<void> {
    const { organizacaoId } = pedido.ator;
    const mudanca = { organizacaoId, id: anterior.id, versao: anterior.versao, funcao: null };
    const retirada = await this.deps.categorias.mudarFuncao(tx, mudanca);
    if (retirada === null) throw estadoAlterado();
    await this.auditar(tx, pedido, {
      acao: 'categoria.retirar_funcao',
      categoriaId: anterior.id,
      antes: { funcao: anterior.funcao, versao: anterior.versao },
      depois: { funcao: null, versao: retirada.versao, atribuidaA: pedido.id },
    });
  }

  /** A trava da árvore (primeiro comando da transação), as categorias e as linhas da DRE. */
  private async lerPlano(tx: Tx, ator: Ator): Promise<PlanoLido> {
    const { organizacaoId } = ator;
    await this.deps.categorias.travarArvore(tx, organizacaoId);
    const categorias = await this.deps.categorias.listarDaEmpresa(tx, organizacaoId);
    const linhas = await this.deps.linhas.listar(tx, organizacaoId);
    return {
      arvore: ArvoreDeCategorias.de(categorias),
      linhas: new Map(linhas.map((linha) => [linha.id, linha])),
    };
  }

  /**
   * D56 (P-36): natureza ou analítica não mudam em categoria usada no rateio de título não
   * cancelado, nem no de recorrência ativa ou pausada (D119 i): 422 `categoria_em_uso`. Só confere
   * quando um dos dois muda de fato; trava antes a linha da categoria, para enxergar o rateio gravado em
   * paralelo.
   */
  private async conferirUso(tx: Tx, ator: Ator, mudanca: MudancaProposta): Promise<void> {
    const { atual, proposta } = mudanca;
    if (!CAMPOS_PRESOS_AO_USO.some((campo) => atual[campo] !== proposta[campo])) return;
    const chave = { organizacaoId: ator.organizacaoId, id: atual.id };
    await this.deps.categorias.travarCategoria(tx, chave);
    const { categorias } = this.deps;
    const emUso =
      (await categorias.emUsoEmTitulo(tx, chave)) || (await categorias.emUsoEmRecorrencia(tx, chave));
    if (emUso) throw new ErroRegra('categoria_em_uso');
  }

  /** P-49: mudar de pai pode tirar a categoria do alcance das regras de aprovação. */
  private async conferirAlcance(tx: Tx, ator: Ator, mudanca: MudancaDePai): Promise<void> {
    const { atual, antes, depois } = mudanca;
    if (depois.no(atual.id)?.paiId === atual.paiId) return;
    const { id, versao } = atual;
    const destino = 'categoria';
    await this.deps.alcance.conferirMudanca(tx, { ator, destino, id, versao: versao + 1, antes, depois });
  }

  /** A árvore com a proposta, se passa nas regras (422) e o código é livre (409). */
  private conferir(plano: PlanoLido, proposta: DadosDaCategoria): ArvoreDeCategorias<DadosDaCategoria> {
    const arvore = plano.arvore.comProposta(proposta);
    const recusa = this.deps.conferencia.primeiraRecusa(proposta, { arvore, linhas: plano.linhas });
    if (recusa !== null) throw new ErroRegra(recusa);
    if (arvore.codigoEmUso(proposta.codigo, proposta.id)) {
      throw new ErroConflito('categoria_codigo_existente');
    }
    return arvore;
  }

  private paraDto(
    arvore: ArvoreDeCategorias<DadosDaCategoria>,
    dados: DadosDaCategoria,
    ator: Ator,
  ): CategoriaDto {
    return this.deps.mapper.paraDto(dados, arvore.nivelDe(dados.id) ?? 1, ator);
  }

  private async auditar(tx: Tx, pedido: Pedido, registro: Registro): Promise<void> {
    const { ator, origem } = pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.categoriaId,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: registro.depois,
      origem,
    });
  }
}
