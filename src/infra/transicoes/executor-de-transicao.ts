import type { Origem } from '../../domain/estados/tipos.js';
import { ErroConflito, ErroNaoEncontrado } from '../../shared/errors/index.js';
import { exigirJustificativa } from '../../shared/validators/justificativa.js';
import type { Tx } from '../db/banco.js';
import type {
  AlvoDoLote,
  ComandoDeTransicao,
  PedidoTransicao,
  PedidoTransicaoEmLote,
  ResultadoDoAlvo,
  ResultadoTransicao,
} from './pedido-transicao.js';
import type {
  DadoAuditado,
  EventoDeDominio,
  PublicadorDeEventos,
  RegistradorDeAuditoria,
  RegistroDeAuditoria,
  RepositorioDeEstado,
  StatusAtual,
} from './portas.js';
import type { CamposExtras, TabelaComEstado, ValorDeCampo } from './tabelas-com-estado.js';

/** A mudança de uma linha, já aceita pela máquina (`versao` é a lida). */
interface Mudanca<E extends string> {
  readonly id: string;
  readonly organizacaoId: string;
  readonly de: E;
  readonly para: E;
  readonly versao: number;
  readonly justificativa: string | undefined;
  readonly campos: CamposExtras;
}

function auditavel(valor: ValorDeCampo): DadoAuditado {
  return valor instanceof Date ? valor.toISOString() : valor;
}

/**
 * Único caminho para mudar status. Valida na máquina, grava com trava otimista (status + versão),
 * registra a auditoria (o histórico do ZFlow) e publica o evento, tudo na transação recebida.
 * `X` é a transação e `T` a lista de tabelas; em produção, `Tx` e a lista fechada.
 *
 * Auditoria: o nome da máquina é o prefixo e a ação é o verbo do catálogo de auditoria
 * (docs/02 §9); o registro do executor É o registro do catálogo — o service não audita de novo
 * a mesma entidade.
 */
export class ExecutorDeTransicao<X = Tx, T extends string = TabelaComEstado> {
  constructor(
    private readonly estados: RepositorioDeEstado<X, T>,
    private readonly auditor: RegistradorDeAuditoria<X>,
    private readonly outbox: PublicadorDeEventos<X>,
  ) {}

  async executar<E extends string, A extends string, C>(
    tx: X,
    pedido: PedidoTransicao<E, A, C, T>,
  ): Promise<ResultadoTransicao<E>> {
    const atual = await this.estados.lerStatus(tx, pedido.alvo);
    const alvo = { id: pedido.alvo.id, ...(pedido.versao === undefined ? {} : { versao: pedido.versao }) };
    const mudanca = this.planejar(pedido, alvo, atual);
    const { de, para, versao, campos } = mudanca;
    await this.estados.mudarStatus(tx, pedido.alvo, { de, para, versao, campos });
    await this.auditor.registrar(tx, this.registroDe(pedido, mudanca));
    await this.outbox.publicar(tx, this.eventoDe(pedido, mudanca));
    return { de, para, versao: versao + 1 };
  }

  /**
   * A mesma ação em vários alvos da mesma tabela, com as garantias de `executar` para cada um
   * (versão, máquina, justificativa, trava otimista, uma auditoria e um evento por alvo) e um número
   * fixo de comandos SQL (ler, gravar, auditar, publicar). Tudo ou nada: um alvo recusado recusa o
   * lote antes de gravar; uma corrida no UPDATE lança 409 e a transação de quem chama desfaz. Alvo
   * repetido também cai no 409. Lista vazia não faz nada. O UPDATE não garante a ordem das travas:
   * quem pode concorrer com outro lote trava as linhas (ou o dono delas) antes.
   */
  async executarEmLote<E extends string, A extends string, C>(
    tx: X,
    pedido: PedidoTransicaoEmLote<E, A, C, T>,
  ): Promise<ResultadoDoAlvo<E>[]> {
    const { tabela, alvos, campos = {} } = pedido;
    if (alvos.length === 0) return [];
    const ids = alvos.map((alvo) => alvo.id);
    const atuais = await this.estados.lerStatusEmLote(tx, tabela, ids);
    const mudancas = alvos.map((alvo) => {
      const atual = atuais.get(alvo.id);
      if (atual === undefined) throw new ErroNaoEncontrado(tabela);
      return this.planejar(pedido, alvo, atual);
    });
    const gravar = mudancas.map(({ id, de, para, versao }) => ({ id, de, para, versao }));
    await this.estados.mudarStatusEmLote(tx, tabela, { alvos: gravar, campos });
    const registros = mudancas.map((mudanca) => this.registroDe(pedido, mudanca));
    await this.auditor.registrarLote(tx, registros);
    const eventos = mudancas.map((mudanca) => this.eventoDe(pedido, mudanca));
    await this.outbox.publicarLote(tx, eventos);
    return mudancas.map(({ id, de, para, versao }) => ({ id, de, para, versao: versao + 1 }));
  }

  /** Versão → máquina (estado, origem, permissão, guards) → justificativa. Não grava. */
  private planejar<E extends string, A extends string, C>(
    comando: ComandoDeTransicao<E, A, C>,
    alvo: AlvoDoLote,
    atual: StatusAtual,
  ): Mudanca<E> {
    this.exigirVersao(alvo.versao, atual);
    const de = comando.maquina.estado(atual.status);
    const para = comando.maquina.destino({ ...comando, estado: de });
    const justificativa = this.justificativaDe(comando);
    const { organizacaoId, versao } = atual;
    return { id: alvo.id, organizacaoId, de, para, versao, justificativa, campos: comando.campos ?? {} };
  }

  private exigirVersao(esperada: number | undefined, atual: StatusAtual): void {
    if (esperada === undefined || esperada === atual.versao) return;
    throw new ErroConflito('estado_alterado', { versao: atual.versao });
  }

  private justificativaDe<E extends string, A extends string, C>(
    comando: ComandoDeTransicao<E, A, C>,
  ): string | undefined {
    if (comando.maquina.exigeJustificativa(comando.acao)) return exigirJustificativa(comando.justificativa);
    const texto = comando.justificativa?.trim() ?? '';
    return texto === '' ? undefined : texto;
  }

  private registroDe<E extends string, A extends string, C>(
    comando: ComandoDeTransicao<E, A, C>,
    mudanca: Mudanca<E>,
  ): RegistroDeAuditoria {
    return {
      organizacaoId: mudanca.organizacaoId,
      usuarioId: comando.ator.usuarioId,
      acao: `${comando.maquina.nome}.${comando.acao}`,
      entidadeTipo: comando.maquina.nome,
      entidadeId: mudanca.id,
      antes: { ...comando.auditoria?.antes, status: mudanca.de, versao: mudanca.versao },
      depois: { ...comando.auditoria?.depois, ...this.depois(comando.origem, mudanca) },
      origem: comando.requisicao ?? null,
    };
  }

  /** `{ status, versao, origem, justificativa?, ...campos }`, com `Date` em ISO. */
  private depois(origem: Origem, mudanca: Mudanca<string>): Readonly<Record<string, DadoAuditado>> {
    const base = { status: mudanca.para, versao: mudanca.versao + 1, origem };
    const justificativa = mudanca.justificativa === undefined ? {} : { justificativa: mudanca.justificativa };
    const campos = Object.entries(mudanca.campos).map(
      ([coluna, valor]) => [coluna, auditavel(valor)] as const,
    );
    return { ...base, ...justificativa, ...Object.fromEntries(campos) };
  }

  private eventoDe<E extends string, A extends string, C>(
    comando: ComandoDeTransicao<E, A, C>,
    mudanca: Mudanca<E>,
  ): EventoDeDominio {
    return {
      organizacaoId: mudanca.organizacaoId,
      tipo: `${comando.maquina.nome}.status_alterado`,
      agregadoTipo: comando.maquina.nome,
      agregadoId: mudanca.id,
      payload: { acao: comando.acao, de: mudanca.de, para: mudanca.para },
    };
  }
}
