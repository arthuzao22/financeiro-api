import { Arvore } from '../../../domain/arvore/arvore.js';
import type { ConferenciaDoCentroDeCusto } from '../../../domain/centros-de-custo/conferencia-do-centro-de-custo.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { ErroConflito, ErroNaoEncontrado, ErroRegra, ErroTransicao } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { AlcanceDasRegrasService } from '../../aprovacoes/services/alcance-das-regras.service.js';
import type { CentroDeCustoDto, CentroDeCustoMapper } from '../mappers/centro-de-custo.mapper.js';
import type {
  AlteracaoDoCentroDeCusto,
  CamposDoCentroDeCusto,
  CentrosDeCustoRepository,
  DadosDoCentroDeCusto,
} from '../repositories/centros-de-custo.repository.js';
import type { EntradaAlterarCentroDeCusto } from '../validators/alterar-centro-de-custo.validator.js';
import type { EntradaCriarCentroDeCusto } from '../validators/criar-centro-de-custo.validator.js';
import type { EntradaListarCentrosDeCusto } from '../validators/listar-centros-de-custo.validator.js';
import type { EntradaMoverCentroDeCusto } from '../validators/mover-centro-de-custo.validator.js';
import { traduzindoConflitosDoCentro } from './conflitos-do-centro-de-custo.js';
import {
  camposMudadosDoCentro,
  retratoDoCentro,
  retratoDosCamposDoCentro,
  type RetratoDoCentro,
} from './retratos-do-centro-de-custo.js';

export interface DependenciasCentrosDeCusto {
  readonly banco: Banco;
  readonly centros: CentrosDeCustoRepository;
  readonly conferencia: ConferenciaDoCentroDeCusto;
  readonly alcance: Pick<AlcanceDasRegrasService, 'conferirMudanca'>;
  readonly mapper: CentroDeCustoMapper;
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

export interface PedidoDeCriacaoDeCentro extends Pedido {
  readonly entrada: EntradaCriarCentroDeCusto;
}

/** Ação sobre um centro de custo (`:id`), sempre com a versão lida pelo cliente. */
export interface PedidoSobreCentro<E extends Versionada> extends Pedido {
  readonly id: string;
  readonly entrada: E;
}

type ArvoreDosCentros = Arvore<DadosDoCentroDeCusto>;

/** Grava a proposta: `atualizar` (código, nome, pai) ou `mudarAtivo` (situação). */
type Gravacao = (
  repositorio: CentrosDeCustoRepository,
  tx: Tx,
  alteracao: AlteracaoDoCentroDeCusto,
) => Promise<DadosDoCentroDeCusto | null>;

/**
 * Uma escrita sobre um centro existente: dos campos atuais e da entrada, os campos como ficarão.
 * `partida` é a situação exigida antes (ativar e desativar).
 */
interface EscritaDoCentro<E> {
  readonly acao: 'alterar' | 'mover' | 'desativar' | 'ativar';
  readonly partida?: boolean;
  readonly gravar: Gravacao;
  propor(atual: CamposDoCentroDeCusto, entrada: E): CamposDoCentroDeCusto;
}

const atualizar: Gravacao = async (repositorio, tx, alteracao) => repositorio.atualizar(tx, alteracao);
const mudarAtivo: Gravacao = async (repositorio, tx, alteracao) => repositorio.mudarAtivo(tx, alteracao);

const ALTERAR: EscritaDoCentro<EntradaAlterarCentroDeCusto> = {
  acao: 'alterar',
  gravar: atualizar,
  propor: (atual, entrada) => ({
    ...atual,
    codigo: entrada.codigo ?? atual.codigo,
    nome: entrada.nome ?? atual.nome,
  }),
};

const MOVER: EscritaDoCentro<EntradaMoverCentroDeCusto> = {
  acao: 'mover',
  gravar: atualizar,
  propor: (atual, entrada) => ({ ...atual, paiId: entrada.paiId }),
};

const DESATIVAR: EscritaDoCentro<Versionada> = {
  acao: 'desativar',
  partida: true,
  gravar: mudarAtivo,
  propor: (atual) => ({ ...atual, ativo: false }),
};

const ATIVAR: EscritaDoCentro<Versionada> = {
  acao: 'ativar',
  partida: false,
  gravar: mudarAtivo,
  propor: (atual) => ({ ...atual, ativo: true }),
};

interface MudancaDePai {
  readonly atual: DadosDoCentroDeCusto;
  readonly antes: ArvoreDosCentros;
  readonly depois: ArvoreDosCentros;
}

/** Nome da entidade na auditoria e da máquina no erro de transição. */
const ENTIDADE = 'centro_custo';

interface Registro {
  readonly acao: string;
  readonly centroId: string;
  readonly antes?: RetratoDoCentro;
  readonly depois: RetratoDoCentro;
}

const estadoAlterado = (versao?: number): ErroConflito =>
  new ErroConflito('estado_alterado', versao === undefined ? {} : { versao });

/** O centro do `:id` na versão lida: 404 se não é desta empresa, 409 se a versão difere. */
function alvoNaVersao(arvore: ArvoreDosCentros, pedido: PedidoSobreCentro<Versionada>): DadosDoCentroDeCusto {
  const atual = arvore.no(pedido.id);
  if (atual === undefined) throw new ErroNaoEncontrado('Centro de custo');
  if (atual.versao !== pedido.entrada.versao) throw estadoAlterado(atual.versao);
  return atual;
}

function conferirPartida(atual: DadosDoCentroDeCusto, escrita: EscritaDoCentro<never>): void {
  if (escrita.partida === undefined || atual.ativo === escrita.partida) return;
  throw new ErroTransicao(ENTIDADE, escrita.acao, atual.ativo ? 'ativo' : 'inativo');
}

/**
 * Centros de custo da empresa (S3.7, D43 c, D49). Uma transação `comTenant` por ação. Toda escrita
 * pega primeiro a trava da árvore da empresa (a mesma do gatilho `centros_custo_conferir`), lê a
 * árvore e confere o centro como ficará (`ConferenciaDoCentroDeCusto`, 422); o gatilho fica como
 * rede de segurança. Ordem: alvo (404) → versão (409) → situação (409) → sem mudança devolve →
 * regras (422) → código (409) → grava → audita (RN-18).
 */
export class CentrosDeCustoService {
  constructor(private readonly deps: DependenciasCentrosDeCusto) {}

  /** A árvore inteira em pré-ordem, com o nível; o filtro de situação vem depois do cálculo. */
  async listar(ator: Ator, entrada: EntradaListarCentrosDeCusto): Promise<CentroDeCustoDto[]> {
    const centros = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.centros.listarDaEmpresa(tx, ator.organizacaoId),
    );
    const { ativo } = entrada;
    return Arvore.de(centros)
      .emPreOrdem()
      .filter(({ no }) => ativo === undefined || no.ativo === ativo)
      .map(({ no, nivel }) => this.deps.mapper.paraDto(no, nivel, ator));
  }

  /** Nasce ativo. */
  async criar(pedido: PedidoDeCriacaoDeCentro): Promise<CentroDeCustoDto> {
    return traduzindoConflitosDoCentro(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.criarNa(tx, pedido)),
    );
  }

  async alterar(pedido: PedidoSobreCentro<EntradaAlterarCentroDeCusto>): Promise<CentroDeCustoDto> {
    return this.escreverSobTrava(pedido, ALTERAR);
  }

  async mover(pedido: PedidoSobreCentro<EntradaMoverCentroDeCusto>): Promise<CentroDeCustoDto> {
    return this.escreverSobTrava(pedido, MOVER);
  }

  async desativar(pedido: PedidoSobreCentro<Versionada>): Promise<CentroDeCustoDto> {
    return this.escreverSobTrava(pedido, DESATIVAR);
  }

  async ativar(pedido: PedidoSobreCentro<Versionada>): Promise<CentroDeCustoDto> {
    return this.escreverSobTrava(pedido, ATIVAR);
  }

  private async criarNa(tx: Tx, pedido: PedidoDeCriacaoDeCentro): Promise<CentroDeCustoDto> {
    const { ator, entrada } = pedido;
    const lida = await this.lerSobTrava(tx, ator);
    const proposta = { ...entrada, id: novoUuidV7(), ativo: true, versao: 1 };
    const arvore = this.conferir(lida, proposta);
    const novo = { organizacaoId: ator.organizacaoId, id: proposta.id, campos: proposta };
    const criado = await this.deps.centros.criar(tx, novo);
    await this.auditar(tx, pedido, {
      acao: `${ENTIDADE}.criar`,
      centroId: criado.id,
      depois: retratoDoCentro(criado),
    });
    return this.paraDto(arvore, criado, ator);
  }

  private async escreverSobTrava<E extends Versionada>(
    pedido: PedidoSobreCentro<E>,
    escrita: EscritaDoCentro<E>,
  ): Promise<CentroDeCustoDto> {
    return traduzindoConflitosDoCentro(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.escreverNa(tx, pedido, escrita)),
    );
  }

  private async escreverNa<E extends Versionada>(
    tx: Tx,
    pedido: PedidoSobreCentro<E>,
    escrita: EscritaDoCentro<E>,
  ): Promise<CentroDeCustoDto> {
    const { ator } = pedido;
    const lida = await this.lerSobTrava(tx, ator);
    const atual = alvoNaVersao(lida, pedido);
    conferirPartida(atual, escrita);
    const proposta = { ...atual, ...escrita.propor(atual, pedido.entrada) };
    const mudados = camposMudadosDoCentro(atual, proposta);
    if (mudados.length === 0) return this.paraDto(lida, atual, ator);
    const arvore = this.conferir(lida, proposta);
    await this.conferirAlcance(tx, ator, { atual, antes: lida, depois: arvore });
    const alteracao = {
      organizacaoId: ator.organizacaoId,
      id: atual.id,
      versao: atual.versao,
      campos: proposta,
    };
    const gravado = await escrita.gravar(this.deps.centros, tx, alteracao);
    if (gravado === null) throw estadoAlterado();
    await this.auditar(tx, pedido, {
      acao: `${ENTIDADE}.${escrita.acao}`,
      centroId: atual.id,
      antes: retratoDosCamposDoCentro(atual, mudados),
      depois: retratoDosCamposDoCentro(gravado, mudados),
    });
    return this.paraDto(arvore, gravado, ator);
  }

  /** A trava da árvore (primeiro comando da transação) e os centros da empresa. */
  private async lerSobTrava(tx: Tx, ator: Ator): Promise<ArvoreDosCentros> {
    await this.deps.centros.travarArvore(tx, ator.organizacaoId);
    return Arvore.de(await this.deps.centros.listarDaEmpresa(tx, ator.organizacaoId));
  }

  /** P-49: mudar de pai pode tirar o centro do alcance das regras de aprovação. */
  private async conferirAlcance(tx: Tx, ator: Ator, mudanca: MudancaDePai): Promise<void> {
    const { atual, antes, depois } = mudanca;
    if (depois.no(atual.id)?.paiId === atual.paiId) return;
    const { id, versao } = atual;
    const destino = 'centro_custo';
    await this.deps.alcance.conferirMudanca(tx, { ator, destino, id, versao: versao + 1, antes, depois });
  }

  /** A árvore com a proposta, se passa nas regras (422) e o código é livre (409). */
  private conferir(lida: ArvoreDosCentros, proposta: DadosDoCentroDeCusto): ArvoreDosCentros {
    const arvore = lida.comProposta(proposta);
    const recusa = this.deps.conferencia.primeiraRecusa(proposta, arvore);
    if (recusa !== null) throw new ErroRegra(recusa.codigo, recusa.detalhes);
    if (arvore.codigoEmUso(proposta.codigo, proposta.id)) {
      throw new ErroConflito('centro_custo_codigo_existente');
    }
    return arvore;
  }

  private paraDto(arvore: ArvoreDosCentros, dados: DadosDoCentroDeCusto, ator: Ator): CentroDeCustoDto {
    return this.deps.mapper.paraDto(dados, arvore.nivelDe(dados.id) ?? 1, ator);
  }

  private async auditar(tx: Tx, pedido: Pedido, registro: Registro): Promise<void> {
    const { ator, origem } = pedido;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: registro.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: registro.centroId,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: registro.depois,
      origem,
    });
  }
}
