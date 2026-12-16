import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra, ErroTransicao } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { LinhaDreDto, LinhaDreMapper } from '../mappers/linha-dre.mapper.js';
import type { CategoriasRepository } from '../repositories/categorias.repository.js';
import type {
  DadosDaLinhaDre,
  LinhasDreRepository,
  PosicaoDaLinha,
} from '../repositories/linhas-dre.repository.js';
import type { EntradaAlterarLinhaDre } from '../validators/alterar-linha-dre.validator.js';
import type { EntradaCriarLinhaDre } from '../validators/criar-linha-dre.validator.js';
import type { EntradaListarLinhasDre } from '../validators/listar-linhas-dre.validator.js';
import type { EntradaReordenarLinhasDre } from '../validators/reordenar-linhas-dre.validator.js';
import { traduzindoConflitos } from './conflitos-do-plano.js';
import { camposMudadosDaLinha, retratoDaLinha, retratoDosCampos, type Retrato } from './retratos-do-plano.js';

export interface DependenciasEstruturaDre {
  readonly banco: Banco;
  readonly linhas: LinhasDreRepository;
  /** A trava da árvore (a mesma das categorias) e a contagem de categorias ativas da linha. */
  readonly categorias: Pick<CategoriasRepository, 'travarArvore' | 'contarAtivasNaLinha'>;
  readonly mapper: LinhaDreMapper;
  readonly auditor: Auditor;
}

interface Versionada {
  readonly versao: number;
}

interface Pedido {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
}

export interface PedidoComEntrada<E> extends Pedido {
  readonly entrada: E;
}

/** Ação sobre uma linha (`:id`), sempre com a versão lida pelo cliente. */
export interface PedidoSobreLinhaDre<E extends Versionada> extends PedidoComEntrada<E> {
  readonly id: string;
}

/** A linha do `:id` na versão lida e todas as linhas da empresa, lidas sob a trava. */
interface Alvo {
  readonly atual: DadosDaLinhaDre;
  readonly todas: readonly DadosDaLinhaDre[];
}

/** Desativar e ativar: de onde parte e aonde chega. */
interface TransicaoDaLinha {
  readonly acao: 'desativar' | 'ativar';
  readonly de: boolean;
}

const DESATIVAR: TransicaoDaLinha = { acao: 'desativar', de: true };
const ATIVAR: TransicaoDaLinha = { acao: 'ativar', de: false };

/** Nome da entidade na auditoria e da máquina no erro de transição. */
const ENTIDADE = 'linha_dre';

interface Registro {
  readonly acao: string;
  readonly linhaId: string;
  readonly antes?: Retrato;
  readonly depois: Retrato;
}

const estadoAlterado = (detalhes: Readonly<Record<string, string | number>> = {}): ErroConflito =>
  new ErroConflito('estado_alterado', detalhes);

/** 404 se a linha não é desta empresa, 409 se a versão difere. */
function linhaNaVersao(
  todas: readonly DadosDaLinhaDre[],
  pedido: PedidoSobreLinhaDre<Versionada>,
): DadosDaLinhaDre {
  const atual = todas.find((linha) => linha.id === pedido.id);
  if (atual === undefined) throw new ErroNaoEncontrado('Linha da DRE');
  if (atual.versao !== pedido.entrada.versao) throw estadoAlterado({ versao: atual.versao });
  return atual;
}

/** Código ou ordem já usados por outra linha (ativa ou inativa): 409. */
function conferirUnicos(
  todas: readonly DadosDaLinhaDre[],
  nova: { id: string; codigo: string; ordem: number },
): void {
  const outras = todas.filter((linha) => linha.id !== nova.id);
  if (outras.some((linha) => linha.codigo === nova.codigo)) {
    throw new ErroConflito('linha_dre_codigo_existente');
  }
  if (outras.some((linha) => linha.ordem === nova.ordem)) throw new ErroConflito('linha_dre_ordem_existente');
}

/** Cada linha da lista existe nesta empresa (422) e está na versão lida (409). */
function conferirPosicoes(
  porId: ReadonlyMap<string, DadosDaLinhaDre>,
  posicoes: readonly PosicaoDaLinha[],
): void {
  const inexistente = posicoes.find((posicao) => !porId.has(posicao.id));
  if (inexistente !== undefined) throw new ErroRegra('linha_dre_inexistente', { id: inexistente.id });
  for (const posicao of posicoes) {
    const atual = porId.get(posicao.id);
    if (atual !== undefined && atual.versao !== posicao.versao) {
      throw estadoAlterado({ id: atual.id, versao: atual.versao });
    }
  }
}

/** A ordem final de todas as linhas não se repete (as fora da lista ficam onde estão). */
function conferirOrdemFinal(todas: readonly DadosDaLinhaDre[], posicoes: readonly PosicaoDaLinha[]): void {
  const final = new Map(todas.map((linha) => [linha.id, linha.ordem]));
  for (const posicao of posicoes) final.set(posicao.id, posicao.ordem);
  if (new Set(final.values()).size !== final.size) throw new ErroConflito('linha_dre_ordem_existente');
}

/**
 * Estrutura da DRE da empresa (S3.5, D43). Uma transação `comTenant` por ação; toda escrita pega
 * primeiro a trava da árvore de categorias (a desativação confere as categorias ativas da linha),
 * lê as linhas e confere código e ordem antes de gravar. A unicidade da ordem é adiável: depois de
 * gravar, `SET CONSTRAINTS ... IMMEDIATE` (o 23505 vira 409 aqui, não 500 no COMMIT). O tipo não
 * muda; a ordem muda só por `reordenar`. Auditoria `linha_dre.*` na mesma transação (RN-18).
 */
export class EstruturaDreService {
  constructor(private readonly deps: DependenciasEstruturaDre) {}

  /** Por ordem. */
  async listar(ator: Ator, entrada: EntradaListarLinhasDre): Promise<LinhaDreDto[]> {
    const linhas = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.linhas.listar(tx, ator.organizacaoId),
    );
    const { ativo } = entrada;
    return linhas
      .filter((linha) => ativo === undefined || linha.ativo === ativo)
      .map((linha) => this.deps.mapper.paraDto(linha, ator));
  }

  async criar(pedido: PedidoComEntrada<EntradaCriarLinhaDre>): Promise<LinhaDreDto> {
    return traduzindoConflitos(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.criarNa(tx, pedido)),
    );
  }

  /** Código, nome e sinal. Sem mudança real: devolve a atual sem gravar nem auditar. */
  async alterar(pedido: PedidoSobreLinhaDre<EntradaAlterarLinhaDre>): Promise<LinhaDreDto> {
    return this.sobLinha(pedido, async (tx, alvo) => this.alterarNa(tx, pedido, alvo));
  }

  async desativar(pedido: PedidoSobreLinhaDre<Versionada>): Promise<LinhaDreDto> {
    return this.sobLinha(pedido, async (tx, alvo) =>
      this.transicionar(tx, pedido, { alvo, transicao: DESATIVAR }),
    );
  }

  async ativar(pedido: PedidoSobreLinhaDre<Versionada>): Promise<LinhaDreDto> {
    return this.sobLinha(pedido, async (tx, alvo) =>
      this.transicionar(tx, pedido, { alvo, transicao: ATIVAR }),
    );
  }

  /** Novas posições num único UPDATE; devolve todas as linhas por ordem. */
  async reordenar(pedido: PedidoComEntrada<EntradaReordenarLinhasDre>): Promise<LinhaDreDto[]> {
    return traduzindoConflitos(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.reordenarNa(tx, pedido)),
    );
  }

  private async criarNa(tx: Tx, pedido: PedidoComEntrada<EntradaCriarLinhaDre>): Promise<LinhaDreDto> {
    const { ator, entrada } = pedido;
    const todas = await this.lerSobTrava(tx, ator);
    const nova = { ...entrada, organizacaoId: ator.organizacaoId, id: novoUuidV7() };
    conferirUnicos(todas, nova);
    const criada = await this.deps.linhas.criar(tx, nova);
    await this.deps.linhas.conferirOrdemUnica(tx);
    await this.auditar(tx, pedido, {
      acao: 'linha_dre.criar',
      linhaId: criada.id,
      depois: retratoDaLinha(criada),
    });
    return this.deps.mapper.paraDto(criada, ator);
  }

  private async sobLinha<E extends Versionada>(
    pedido: PedidoSobreLinhaDre<E>,
    acao: (tx: Tx, alvo: Alvo) => Promise<LinhaDreDto>,
  ): Promise<LinhaDreDto> {
    return traduzindoConflitos(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => {
        const todas = await this.lerSobTrava(tx, pedido.ator);
        return acao(tx, { atual: linhaNaVersao(todas, pedido), todas });
      }),
    );
  }

  private async alterarNa(
    tx: Tx,
    pedido: PedidoSobreLinhaDre<EntradaAlterarLinhaDre>,
    alvo: Alvo,
  ): Promise<LinhaDreDto> {
    const { ator, entrada } = pedido;
    const { atual } = alvo;
    const proposta = {
      ...atual,
      codigo: entrada.codigo ?? atual.codigo,
      nome: entrada.nome ?? atual.nome,
      sinal: entrada.sinal === undefined ? atual.sinal : entrada.sinal,
    };
    const mudados = camposMudadosDaLinha(atual, proposta);
    if (mudados.length === 0) return this.deps.mapper.paraDto(atual, ator);
    if ((proposta.tipo === 'soma') !== (proposta.sinal !== null)) {
      throw new ErroRegra('linha_dre_sinal_incompativel');
    }
    conferirUnicos(alvo.todas, proposta);
    const gravada = await this.deps.linhas.atualizar(tx, { ...proposta, organizacaoId: ator.organizacaoId });
    if (gravada === null) throw estadoAlterado();
    await this.auditar(tx, pedido, {
      acao: 'linha_dre.alterar',
      linhaId: atual.id,
      antes: retratoDosCampos(atual, mudados),
      depois: retratoDosCampos(gravada, mudados),
    });
    return this.deps.mapper.paraDto(gravada, ator);
  }

  /** 409 `transicao_invalida` fora da situação de partida; desativar exige linha sem categoria ativa. */
  private async transicionar(
    tx: Tx,
    pedido: PedidoSobreLinhaDre<Versionada>,
    passo: { readonly alvo: Alvo; readonly transicao: TransicaoDaLinha },
  ): Promise<LinhaDreDto> {
    const { ator } = pedido;
    const { atual } = passo.alvo;
    const { transicao } = passo;
    if (atual.ativo !== transicao.de) {
      throw new ErroTransicao(ENTIDADE, transicao.acao, atual.ativo ? 'ativa' : 'inativa');
    }
    if (transicao.de) await this.exigirSemCategoriaAtiva(tx, ator, atual.id);
    const mudanca = {
      organizacaoId: ator.organizacaoId,
      id: atual.id,
      versao: atual.versao,
      ativo: !transicao.de,
    };
    const gravada = await this.deps.linhas.mudarAtivo(tx, mudanca);
    if (gravada === null) throw estadoAlterado();
    await this.auditar(tx, pedido, {
      acao: `${ENTIDADE}.${transicao.acao}`,
      linhaId: atual.id,
      antes: { ativo: atual.ativo, versao: atual.versao },
      depois: { ativo: gravada.ativo, versao: gravada.versao },
    });
    return this.deps.mapper.paraDto(gravada, ator);
  }

  private async exigirSemCategoriaAtiva(tx: Tx, ator: Ator, linhaDreId: string): Promise<void> {
    const chave = { organizacaoId: ator.organizacaoId, linhaDreId };
    const categoriasAtivas = await this.deps.categorias.contarAtivasNaLinha(tx, chave);
    if (categoriasAtivas > 0) throw new ErroRegra('linha_dre_com_categoria_ativa', { categoriasAtivas });
  }

  private async reordenarNa(
    tx: Tx,
    pedido: PedidoComEntrada<EntradaReordenarLinhasDre>,
  ): Promise<LinhaDreDto[]> {
    const { ator } = pedido;
    const todas = await this.lerSobTrava(tx, ator);
    const porId = new Map(todas.map((linha) => [linha.id, linha]));
    const posicoes = pedido.entrada.linhas;
    conferirPosicoes(porId, posicoes);
    conferirOrdemFinal(todas, posicoes);
    const mudadas = posicoes.filter((posicao) => porId.get(posicao.id)?.ordem !== posicao.ordem);
    if (mudadas.length === 0) return todas.map((linha) => this.deps.mapper.paraDto(linha, ator));
    const gravadas = await this.deps.linhas.reordenar(tx, ator.organizacaoId, mudadas);
    if (gravadas.length !== mudadas.length) throw estadoAlterado();
    await this.deps.linhas.conferirOrdemUnica(tx);
    const depois = await this.deps.linhas.listar(tx, ator.organizacaoId);
    await this.auditarReordenacao(tx, pedido, { antes: porId, depois, mudadas });
    return depois.map((linha) => this.deps.mapper.paraDto(linha, ator));
  }

  /** Um registro `linha_dre.reordenar` por linha que mudou de lugar. */
  private async auditarReordenacao(
    tx: Tx,
    pedido: Pedido,
    reordenacao: {
      readonly antes: ReadonlyMap<string, DadosDaLinhaDre>;
      readonly depois: readonly DadosDaLinhaDre[];
      readonly mudadas: readonly PosicaoDaLinha[];
    },
  ): Promise<void> {
    const ids = new Set(reordenacao.mudadas.map((posicao) => posicao.id));
    for (const gravada of reordenacao.depois.filter((linha) => ids.has(linha.id))) {
      const antes = reordenacao.antes.get(gravada.id);
      await this.auditar(tx, pedido, {
        acao: 'linha_dre.reordenar',
        linhaId: gravada.id,
        antes: { ordem: antes?.ordem ?? null, versao: antes?.versao ?? null },
        depois: { ordem: gravada.ordem, versao: gravada.versao },
      });
    }
  }

  /** A trava da árvore (primeiro comando da transação) e as linhas da empresa. */
  private async lerSobTrava(tx: Tx, ator: Ator): Promise<DadosDaLinhaDre[]> {
    await this.deps.categorias.travarArvore(tx, ator.organizacaoId);
    return this.deps.linhas.listar(tx, ator.organizacaoId);
  }

  private async auditar(tx: Tx, pedido: Pedido, registro: Registro): Promise<void> {
    const { ator, origem } = pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.linhaId,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: registro.depois,
      origem,
    });
  }
}
