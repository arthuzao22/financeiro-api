import { montarRegra } from '../../../domain/aprovacoes/regra-de-aprovacao.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import type { PublicadorDeEventos } from '../../../infra/transicoes/portas.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import {
  AGREGADO_DA_REGRA,
  EVENTO_REGRA_MUDOU,
  type AcaoNaRegra,
  type PayloadDaRegraMudou,
} from '../eventos/eventos-de-aprovacoes.js';
import type { RegraDeAprovacaoDto, RegraDeAprovacaoMapper } from '../mappers/regra-de-aprovacao.mapper.js';
import type {
  RegraGravada,
  RegrasDeAprovacaoRepository,
} from '../repositories/regras-de-aprovacao.repository.js';
import type { EntradaAlterarRegra } from '../validators/alterar-regra-de-aprovacao.validator.js';
import type { EntradaCriarRegra } from '../validators/criar-regra-de-aprovacao.validator.js';
import type { EntradaListarRegras } from '../validators/listar-regras-de-aprovacao.validator.js';
import {
  acaoNaRegra,
  camposMudados,
  regraAlterada,
  regraNova,
  retratoDaRegra,
  type CampoDaRegra,
  type RetratoDaRegra,
} from './proposta-da-regra.js';
import { exigirReferencias, type ReferenciasDasRegrasService } from './referencias-das-regras.service.js';

/** Ativas e inativas: a escolha da regra (S5.4) lê todas as ativas a cada título. */
export const MAXIMO_DE_REGRAS_POR_EMPRESA = 100;

export interface DependenciasRegrasDeAprovacao {
  readonly banco: Banco;
  readonly regras: RegrasDeAprovacaoRepository;
  readonly referencias: ReferenciasDasRegrasService;
  readonly mapper: RegraDeAprovacaoMapper;
  readonly auditor: Auditor;
  readonly outbox: Pick<PublicadorDeEventos<Tx>, 'publicar'>;
}

/** Quem pede e de onde (para a auditoria). */
interface Pedido {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
}

export interface PedidoDeCriacaoDeRegra extends Pedido {
  readonly entrada: EntradaCriarRegra;
}

export interface PedidoDeAlteracaoDeRegra extends Pedido {
  readonly id: string;
  readonly entrada: EntradaAlterarRegra;
}

/** A regra travada, como ficará (ainda na versão lida) e o que muda. */
interface Alteracao {
  readonly atual: RegraGravada;
  readonly nova: RegraGravada;
  readonly mudados: readonly CampoDaRegra[];
}

interface Registro {
  readonly acao: 'criar' | 'alterar';
  readonly regraId: string;
  readonly antes?: RetratoDaRegra;
  readonly depois: RetratoDaRegra;
}

/** O que avisar aos outros administradores: a regra como ficou e o que houve com ela. */
interface Mudanca {
  readonly regra: RegraGravada;
  readonly acao: AcaoNaRegra;
}

/** Nome da entidade na auditoria. */
const ENTIDADE = 'regra_aprovacao';

const estadoAlterado = (versao?: number): ErroConflito =>
  new ErroConflito('estado_alterado', versao === undefined ? {} : { versao });

function existente(regra: RegraGravada | null): RegraGravada {
  if (regra === null) throw new ErroNaoEncontrado('Regra de aprovação');
  return regra;
}

/**
 * Regras de aprovação da empresa ativa (S5.3; RN-08, RN-09, D60, D61). Uma transação `comTenant` por
 * ação, com a auditoria (RN-18) e o evento que avisa os outros administradores (S5.6b) dentro. Mudar,
 * ativar ou desativar uma regra não mexe em solicitação em curso (vale o retrato) nem em título já aberto
 * (D60 f). Avisos nunca impedem salvar (D61 g).
 */
export class RegrasDeAprovacaoService {
  constructor(private readonly deps: DependenciasRegrasDeAprovacao) {}

  async listar(ator: Ator, entrada: EntradaListarRegras): Promise<RegraDeAprovacaoDto[]> {
    const { organizacaoId } = ator;
    const { regras, referencias } = await this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const lidas = await this.deps.regras.listar(tx, { organizacaoId, ativo: entrada.ativo });
      return { regras: lidas, referencias: await this.deps.referencias.carregar(tx, ator, lidas) };
    });
    return regras.map((regra) => this.deps.mapper.paraDto(regra, referencias, ator));
  }

  async obter(ator: Ator, id: string): Promise<RegraDeAprovacaoDto> {
    const { organizacaoId } = ator;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.paraDto(tx, ator, existente(await this.deps.regras.obter(tx, { organizacaoId, id }))),
    );
  }

  /** Regra inválida (422) → teto da empresa (422) → referências (422) → grava → audita → publica. */
  async criar(pedido: PedidoDeCriacaoDeRegra): Promise<RegraDeAprovacaoDto> {
    const { ator } = pedido;
    const { organizacaoId } = ator;
    const regra = regraNova(novoUuidV7(), pedido.entrada);
    montarRegra(regra);
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      await this.exigirVaga(tx, organizacaoId);
      const referencias = await this.deps.referencias.carregar(tx, ator, [regra]);
      exigirReferencias(regra, referencias);
      await this.deps.regras.criar(tx, { organizacaoId, regra });
      await this.auditar(tx, pedido, { acao: 'criar', regraId: regra.id, depois: retratoDaRegra(regra) });
      await this.publicar(tx, ator, { regra, acao: 'criada' });
      return this.deps.mapper.paraDto(regra, referencias, ator);
    });
  }

  /** Trava (404) → versão (409) → sem mudança devolve a atual → grava. */
  async alterar(pedido: PedidoDeAlteracaoDeRegra): Promise<RegraDeAprovacaoDto> {
    const { ator, id, entrada } = pedido;
    const { organizacaoId } = ator;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const atual = existente(await this.deps.regras.travar(tx, { organizacaoId, id }));
      if (atual.versao !== entrada.versao) throw estadoAlterado(atual.versao);
      const nova = regraAlterada(atual, entrada);
      const mudados = camposMudados(atual, nova);
      if (mudados.length === 0) return this.paraDto(tx, ator, atual);
      return this.gravar(tx, pedido, { atual, nova, mudados });
    });
  }

  /** Regra final inválida (422) → referências (422) → grava → audita o que mudou, sempre com o nome → publica. */
  private async gravar(
    tx: Tx,
    pedido: PedidoDeAlteracaoDeRegra,
    { atual, nova, mudados }: Alteracao,
  ): Promise<RegraDeAprovacaoDto> {
    const { ator } = pedido;
    const { organizacaoId } = ator;
    montarRegra(nova);
    const referencias = await this.deps.referencias.carregar(tx, ator, [nova]);
    exigirReferencias(nova, referencias);
    if (!(await this.deps.regras.atualizar(tx, { organizacaoId, regra: nova }))) throw estadoAlterado();
    if (mudados.includes('niveis')) await this.deps.regras.trocarNiveis(tx, { organizacaoId, regra: nova });
    const gravada = { ...nova, versao: atual.versao + 1 };
    await this.auditar(tx, pedido, {
      acao: 'alterar',
      regraId: atual.id,
      antes: retratoDaRegra(atual, mudados),
      depois: retratoDaRegra(gravada, mudados),
    });
    await this.publicar(tx, ator, { regra: gravada, acao: acaoNaRegra(gravada, mudados) });
    return this.deps.mapper.paraDto(gravada, referencias, ator);
  }

  /** O teto, com as criações da empresa em fila. */
  private async exigirVaga(tx: Tx, organizacaoId: string): Promise<void> {
    await this.deps.regras.travarCriacao(tx, organizacaoId);
    const total = await this.deps.regras.contar(tx, organizacaoId);
    if (total < MAXIMO_DE_REGRAS_POR_EMPRESA) return;
    throw new ErroRegra('regras_de_aprovacao_demais', { limite: MAXIMO_DE_REGRAS_POR_EMPRESA, total });
  }

  private async paraDto(tx: Tx, ator: Ator, regra: RegraGravada): Promise<RegraDeAprovacaoDto> {
    const referencias = await this.deps.referencias.carregar(tx, ator, [regra]);
    return this.deps.mapper.paraDto(regra, referencias, ator);
  }

  private async publicar(tx: Tx, ator: Ator, { regra, acao }: Mudanca): Promise<void> {
    const payload: PayloadDaRegraMudou = { acao, autorId: ator.usuarioId, versao: regra.versao };
    await this.deps.outbox.publicar(tx, {
      organizacaoId: ator.organizacaoId,
      tipo: EVENTO_REGRA_MUDOU,
      agregadoTipo: AGREGADO_DA_REGRA,
      agregadoId: regra.id,
      payload,
    });
  }

  private async auditar(tx: Tx, pedido: Pedido, registro: Registro): Promise<void> {
    const { ator, origem } = pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: `${ENTIDADE}.${registro.acao}`,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.regraId,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: registro.depois,
      origem,
    });
  }
}
