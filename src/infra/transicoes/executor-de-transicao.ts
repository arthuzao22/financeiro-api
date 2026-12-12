import { ErroConflito } from '../../shared/errors/index.js';
import { exigirJustificativa } from '../../shared/validators/justificativa.js';
import type { Tx } from '../db/banco.js';
import type { PedidoTransicao, ResultadoTransicao } from './pedido-transicao.js';
import type {
  DadoAuditado,
  PublicadorDeEventos,
  RegistradorDeAuditoria,
  RepositorioDeEstado,
  StatusAtual,
} from './portas.js';
import type { CamposExtras, TabelaComEstado, ValorDeCampo } from './tabelas-com-estado.js';

interface Mudanca {
  readonly organizacaoId: string;
  readonly de: string;
  readonly para: string;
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
    this.exigirVersao(pedido.versao, atual);
    const de = pedido.maquina.estado(atual.status);
    const para = pedido.maquina.destino({ ...pedido, estado: de });
    const justificativa = this.justificativaDe(pedido);
    const campos = pedido.campos ?? {};
    await this.estados.mudarStatus(tx, pedido.alvo, { de, para, versao: atual.versao, campos });
    const { organizacaoId, versao } = atual;
    const mudanca = { organizacaoId, de, para, versao, justificativa, campos };
    await this.auditar(tx, pedido, mudanca);
    await this.publicarEvento(tx, pedido, mudanca);
    return { de, para, versao: atual.versao + 1 };
  }

  private exigirVersao(esperada: number | undefined, atual: StatusAtual): void {
    if (esperada === undefined || esperada === atual.versao) return;
    throw new ErroConflito('estado_alterado', { versao: atual.versao });
  }

  private justificativaDe<E extends string, A extends string, C>(
    pedido: PedidoTransicao<E, A, C, T>,
  ): string | undefined {
    if (pedido.maquina.exigeJustificativa(pedido.acao)) return exigirJustificativa(pedido.justificativa);
    const texto = pedido.justificativa?.trim() ?? '';
    return texto === '' ? undefined : texto;
  }

  private async auditar<E extends string, A extends string, C>(
    tx: X,
    pedido: PedidoTransicao<E, A, C, T>,
    mudanca: Mudanca,
  ): Promise<void> {
    await this.auditor.registrar(tx, {
      organizacaoId: mudanca.organizacaoId,
      usuarioId: pedido.ator.usuarioId,
      acao: `${pedido.maquina.nome}.${pedido.acao}`,
      entidadeTipo: pedido.maquina.nome,
      entidadeId: pedido.alvo.id,
      antes: { status: mudanca.de, versao: mudanca.versao },
      depois: this.depois(pedido, mudanca),
      origem: pedido.requisicao ?? null,
    });
  }

  /** `{ status, versao, origem, justificativa?, ...campos }`, com `Date` em ISO. */
  private depois<E extends string, A extends string, C>(
    pedido: PedidoTransicao<E, A, C, T>,
    mudanca: Mudanca,
  ): Readonly<Record<string, DadoAuditado>> {
    const base = { status: mudanca.para, versao: mudanca.versao + 1, origem: pedido.origem };
    const justificativa = mudanca.justificativa === undefined ? {} : { justificativa: mudanca.justificativa };
    const campos = Object.entries(mudanca.campos).map(
      ([coluna, valor]) => [coluna, auditavel(valor)] as const,
    );
    return { ...base, ...justificativa, ...Object.fromEntries(campos) };
  }

  private async publicarEvento<E extends string, A extends string, C>(
    tx: X,
    pedido: PedidoTransicao<E, A, C, T>,
    mudanca: Mudanca,
  ): Promise<void> {
    await this.outbox.publicar(tx, {
      organizacaoId: mudanca.organizacaoId,
      tipo: `${pedido.maquina.nome}.status_alterado`,
      agregadoTipo: pedido.maquina.nome,
      agregadoId: pedido.alvo.id,
      payload: { acao: pedido.acao, de: mudanca.de, para: mudanca.para },
    });
  }
}
