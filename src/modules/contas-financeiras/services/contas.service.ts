import type { PoliticaDaConta } from '../../../domain/contas-financeiras/politica-da-conta.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  ErroConflito,
  ErroNaoEncontrado,
  ErroTransicao,
  type ErroRegra,
} from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { ContaFinanceiraDto, ContaMapper } from '../mappers/conta.mapper.js';
import type { CamposDaConta, ContasRepository, DadosDaConta } from '../repositories/contas.repository.js';
import type { EntradaAlterarConta } from '../validators/alterar-conta.validator.js';
import type { EntradaCriarConta } from '../validators/criar-conta.validator.js';
import type { EntradaListarContas } from '../validators/listar-contas.validator.js';
import type { AvisosDaContaService } from './avisos-da-conta.service.js';
import { traduzindoConflitosDaConta } from './conflitos-da-conta.js';
import {
  gruposQueMudam,
  protegidosQueMudam,
  retratoCompleto,
  retratoDaAlteracao,
  type Retrato,
} from './retratos-da-conta.js';
import type { VerificadorDeUsoDaConta } from './verificador-de-uso-da-conta.js';

export interface DependenciasContas {
  readonly banco: Banco;
  readonly contas: ContasRepository;
  readonly fuso: FusoDaEmpresaRepository;
  readonly verificadorDeUso: VerificadorDeUsoDaConta;
  readonly politica: PoliticaDaConta;
  readonly mapper: ContaMapper;
  readonly auditor: Auditor;
  readonly avisos: Pick<AvisosDaContaService, 'contaCriada'>;
  readonly agora: () => Date;
}

export interface PedidoDeCriacao {
  readonly ator: Ator;
  readonly entrada: EntradaCriarConta;
  readonly origem: OrigemRequisicao;
}

/** Ação sobre uma conta (`:id`), sempre com a versão lida pelo cliente. */
export interface PedidoSobreConta<E extends { readonly versao: number }> {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: E;
  readonly origem: OrigemRequisicao;
}

/** Desativar e ativar: de onde parte, aonde chega, a recusa da política e o retrato auditado. */
interface TransicaoDaConta {
  readonly acao: 'desativar' | 'ativar';
  readonly de: boolean;
  readonly para: boolean;
  recusa(politica: PoliticaDaConta, atual: DadosDaConta): ErroRegra | null;
  retrato(dados: DadosDaConta): Retrato;
}

const DESATIVAR: TransicaoDaConta = {
  acao: 'desativar',
  de: true,
  para: false,
  recusa: (politica, atual) => politica.recusaDesativar(atual.saldoAtual),
  retrato: (d) => ({ ativo: d.ativo, versao: d.versao, saldoAtual: d.saldoAtual.paraDecimal() }),
};

const ATIVAR: TransicaoDaConta = {
  acao: 'ativar',
  de: false,
  para: true,
  recusa: () => null,
  retrato: (d) => ({ ativo: d.ativo, versao: d.versao }),
};

/** Nome da entidade na auditoria e da máquina no erro de transição. */
const ENTIDADE = 'conta';

interface Registro {
  readonly acao: string;
  readonly contaId: string;
  readonly antes?: Retrato;
  readonly depois: Retrato;
}

const contaNaoEncontrada = (): ErroNaoEncontrado => new ErroNaoEncontrado('Conta');
const estadoAlterado = (versao?: number): ErroConflito =>
  new ErroConflito('estado_alterado', versao === undefined ? {} : { versao });
const estadoDa = (ativo: boolean): string => (ativo ? 'ativa' : 'inativa');

function existente(dados: DadosDaConta | null): DadosDaConta {
  if (dados === null) throw contaNaoEncontrada();
  return dados;
}

/** A ação só parte do estado `de`: senão 409 `transicao_invalida`. */
function conferirEstado(atual: DadosDaConta, transicao: TransicaoDaConta): void {
  if (atual.ativo === transicao.de) return;
  throw new ErroTransicao(ENTIDADE, transicao.acao, estadoDa(atual.ativo));
}

function lancar(recusa: ErroRegra | null): void {
  if (recusa !== null) throw recusa;
}

function camposDaCriacao(entrada: EntradaCriarConta): CamposDaConta {
  return { ...entrada, dataSaldoInicial: DataDeNegocio.deTexto(entrada.dataSaldoInicial) };
}

/** O que veio no PATCH substitui o gravado; o resto fica. */
function camposDaAlteracao(atual: CamposDaConta, entrada: EntradaAlterarConta): CamposDaConta {
  const { dataSaldoInicial } = entrada;
  return {
    tipo: entrada.tipo ?? atual.tipo,
    nome: entrada.nome ?? atual.nome,
    bancoCodigo: entrada.bancoCodigo === undefined ? atual.bancoCodigo : entrada.bancoCodigo,
    agencia: entrada.agencia === undefined ? atual.agencia : entrada.agencia,
    conta: entrada.conta === undefined ? atual.conta : entrada.conta,
    saldoInicial: entrada.saldoInicial ?? atual.saldoInicial,
    dataSaldoInicial:
      dataSaldoInicial === undefined ? atual.dataSaldoInicial : DataDeNegocio.deTexto(dataSaldoInicial),
  };
}

/**
 * Contas financeiras da empresa ativa (`docs/03` S3.6, D48). Uma transação `comTenant` por ação;
 * auditoria `conta.*` na mesma transação. Saldo inicial, data de corte e tipo só mudam sem uso
 * (`VerificadorDeUsoDaConta`); a data de corte é hoje ou passado no fuso da empresa; desativar só
 * com saldo zero. `ativo` muda por `UPDATE ... WHERE ativo = :de AND versao = :lida` (a tabela não
 * está em `TABELAS_COM_ESTADO`). Nome e trio repetidos: 409 pelo índice único.
 */
export class ContasService {
  constructor(private readonly deps: DependenciasContas) {}

  /** Por nome, com filtros de situação e tipo. */
  async listar(ator: Ator, entrada: EntradaListarContas): Promise<ContaFinanceiraDto[]> {
    const { organizacaoId } = ator;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const contas = await this.deps.contas.listar(tx, { organizacaoId, ...entrada });
      const ids = contas.map((conta) => conta.id);
      const emUso = await this.deps.verificadorDeUso.contasEmUso(tx, organizacaoId, ids);
      return contas.map((conta) => this.deps.mapper.paraDto(conta, ator, emUso.has(conta.id)));
    });
  }

  async obter(ator: Ator, id: string): Promise<ContaFinanceiraDto> {
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const dados = existente(await this.deps.contas.obter(tx, { organizacaoId: ator.organizacaoId, id }));
      return this.deps.mapper.paraDto(dados, ator, await this.emUso(tx, ator, id));
    });
  }

  /** Data de corte futura: 422. Nome ou trio repetido: 409. Avisa os administradores (D88). */
  async criar(pedido: PedidoDeCriacao): Promise<ContaFinanceiraDto> {
    const { ator } = pedido;
    const campos = camposDaCriacao(pedido.entrada);
    const id = novoUuidV7();
    return traduzindoConflitosDaConta(async () =>
      this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
        await this.conferirDataDeCorte(tx, ator, campos.dataSaldoInicial);
        await this.deps.contas.criar(tx, { organizacaoId: ator.organizacaoId, id, campos });
        const criada = await this.reler(tx, ator, id);
        await this.auditar(tx, pedido, { acao: 'conta.criar', contaId: id, depois: retratoCompleto(criada) });
        await this.deps.avisos.contaCriada(tx, { ator, contaId: id });
        return this.deps.mapper.paraDto(criada, ator, false);
      }),
    );
  }

  /** Só o que veio muda. Sem mudança real: devolve a atual sem gravar nem auditar. */
  async alterar(pedido: PedidoSobreConta<EntradaAlterarConta>): Promise<ContaFinanceiraDto> {
    return traduzindoConflitosDaConta(async () =>
      this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => this.alterarNa(tx, pedido)),
    );
  }

  async desativar(pedido: PedidoSobreConta<{ readonly versao: number }>): Promise<ContaFinanceiraDto> {
    return this.transicionar(pedido, DESATIVAR);
  }

  async ativar(pedido: PedidoSobreConta<{ readonly versao: number }>): Promise<ContaFinanceiraDto> {
    return this.transicionar(pedido, ATIVAR);
  }

  /** Trava → versão → sem mudança sai → uso → data de corte → grava → audita. */
  private async alterarNa(
    tx: Tx,
    pedido: PedidoSobreConta<EntradaAlterarConta>,
  ): Promise<ContaFinanceiraDto> {
    const { ator } = pedido;
    const atual = await this.travarAlvo(tx, pedido);
    const campos = camposDaAlteracao(atual.campos, pedido.entrada);
    const grupos = gruposQueMudam(atual.campos, campos);
    const emUso = await this.emUso(tx, ator, atual.id);
    if (grupos.length === 0) return this.deps.mapper.paraDto(atual, ator, emUso);
    const camposProtegidos = protegidosQueMudam(atual.campos, campos);
    lancar(this.deps.politica.recusaAlteracao({ camposProtegidos, emUso }));
    if (camposProtegidos.includes('dataSaldoInicial')) {
      await this.conferirDataDeCorte(tx, ator, campos.dataSaldoInicial);
    }
    const alteracao = { organizacaoId: ator.organizacaoId, id: atual.id, versao: atual.versao, campos };
    if (!(await this.deps.contas.atualizar(tx, alteracao))) throw estadoAlterado();
    const depois = await this.reler(tx, ator, atual.id);
    await this.auditar(tx, pedido, {
      acao: 'conta.alterar',
      contaId: atual.id,
      antes: retratoDaAlteracao(atual, grupos),
      depois: retratoDaAlteracao(depois, grupos),
    });
    return this.deps.mapper.paraDto(depois, ator, emUso);
  }

  private async transicionar(
    pedido: PedidoSobreConta<{ readonly versao: number }>,
    transicao: TransicaoDaConta,
  ): Promise<ContaFinanceiraDto> {
    const { ator } = pedido;
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const atual = await this.travarAlvo(tx, pedido);
      conferirEstado(atual, transicao);
      lancar(transicao.recusa(this.deps.politica, atual));
      const { organizacaoId } = ator;
      const { id, versao } = atual;
      const mudanca = { organizacaoId, id, versao, de: transicao.de, para: transicao.para };
      if (!(await this.deps.contas.mudarAtivo(tx, mudanca))) throw estadoAlterado();
      const depois = await this.reler(tx, ator, id);
      await this.auditar(tx, pedido, {
        acao: `conta.${transicao.acao}`,
        contaId: id,
        antes: transicao.retrato(atual),
        depois: transicao.retrato(depois),
      });
      return this.deps.mapper.paraDto(depois, ator, await this.emUso(tx, ator, id));
    });
  }

  /** Trava a conta: 404 se não é desta empresa, 409 `estado_alterado` se a versão difere. */
  private async travarAlvo(
    tx: Tx,
    pedido: PedidoSobreConta<{ readonly versao: number }>,
  ): Promise<DadosDaConta> {
    const { ator, id } = pedido;
    const atual = existente(await this.deps.contas.travar(tx, { organizacaoId: ator.organizacaoId, id }));
    if (atual.versao !== pedido.entrada.versao) throw estadoAlterado(atual.versao);
    return atual;
  }

  /** D48 (b): hoje ou passado, no fuso da empresa. */
  private async conferirDataDeCorte(tx: Tx, ator: Ator, data: DataDeNegocio): Promise<void> {
    const fuso = await this.deps.fuso.ler(tx, ator.organizacaoId);
    lancar(this.deps.politica.recusaDataDeCorte(data, DataDeNegocio.hoje(this.deps.agora(), fuso)));
  }

  private async emUso(tx: Tx, ator: Ator, id: string): Promise<boolean> {
    return (await this.deps.verificadorDeUso.contasEmUso(tx, ator.organizacaoId, [id])).has(id);
  }

  private async reler(tx: Tx, ator: Ator, id: string): Promise<DadosDaConta> {
    return existente(await this.deps.contas.obter(tx, { organizacaoId: ator.organizacaoId, id }));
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
      entidadeId: registro.contaId,
      ...(registro.antes === undefined ? {} : { antes: registro.antes }),
      depois: registro.depois,
      origem,
    });
  }
}
