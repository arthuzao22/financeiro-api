import { ErroPermissao, ErroRegra, ErroTransicao, ErroValidacao } from '../../shared/errors/index.js';
import type {
  AtorDaTransicao,
  ConsultaDeAcoes,
  DefinicaoMaquina,
  Origem,
  PedidoDeAcao,
  Transicao,
} from './tipos.js';

/**
 * Máquina de estados declarativa. Não acessa banco: só decide se uma ação é válida
 * e qual é o estado de destino. Quem grava é o ExecutorDeTransicao.
 */
export class MaquinaDeEstados<E extends string, A extends string, C> {
  readonly nome: string;
  private readonly estados: readonly E[];
  private readonly finais: readonly E[];
  private readonly transicoes: ReadonlyMap<A, Transicao<E, C>>;

  constructor(definicao: DefinicaoMaquina<E, A, C>) {
    this.nome = definicao.nome;
    this.estados = definicao.estados;
    this.finais = definicao.finais;
    this.transicoes = new Map(definicao.transicoes);
  }

  /** Converte o texto lido do banco num estado conhecido; recusa valor desconhecido. */
  estado(valor: string): E {
    const encontrado = this.estados.find((estado) => estado === valor);
    if (encontrado === undefined) throw new ErroValidacao('estado_desconhecido');
    return encontrado;
  }

  /** Valida estado de origem, origem, permissão e guards; devolve o estado de destino. */
  destino(pedido: PedidoDeAcao<E, A, C>): E {
    const transicao = this.obter(pedido.acao);
    this.exigirEstadoDeOrigem(transicao, pedido);
    this.exigirOrigem(transicao, pedido.origem);
    this.exigirPermissao(transicao, pedido.ator, pedido.origem);
    this.exigirGuards(transicao, pedido.contexto);
    return transicao.para;
  }

  /** Ações que o ator pode executar agora (vai no DTO como `acoesPermitidas`). */
  acoesPermitidas(consulta: ConsultaDeAcoes<E, C>): A[] {
    return [...this.transicoes.keys()].filter((acao) => this.permite(acao, consulta));
  }

  exigeJustificativa(acao: A): boolean {
    return this.obter(acao).exigeJustificativa === true;
  }

  ehFinal(estado: E): boolean {
    return this.finais.includes(estado);
  }

  private permite(acao: A, consulta: ConsultaDeAcoes<E, C>): boolean {
    const transicao = this.obter(acao);
    return (
      transicao.de.includes(consulta.estado) &&
      transicao.origens.includes(consulta.origem) &&
      this.temPermissao(transicao, consulta.ator, consulta.origem) &&
      (transicao.guards ?? []).every((guard) => guard.permite(consulta.contexto))
    );
  }

  private obter(acao: A): Transicao<E, C> {
    const transicao = this.transicoes.get(acao);
    if (!transicao) throw new ErroValidacao('acao_desconhecida');
    return transicao;
  }

  private exigirEstadoDeOrigem(transicao: Transicao<E, C>, pedido: PedidoDeAcao<E, A, C>): void {
    if (transicao.de.includes(pedido.estado)) return;
    throw new ErroTransicao(this.nome, pedido.acao, pedido.estado);
  }

  private exigirOrigem(transicao: Transicao<E, C>, origem: Origem): void {
    if (transicao.origens.includes(origem)) return;
    throw new ErroPermissao('origem_nao_permitida', { origem });
  }

  private exigirPermissao(transicao: Transicao<E, C>, ator: AtorDaTransicao, origem: Origem): void {
    if (this.temPermissao(transicao, ator, origem)) return;
    throw new ErroPermissao('sem_permissao', { permissao: transicao.permissao });
  }

  private temPermissao(transicao: Transicao<E, C>, ator: AtorDaTransicao, origem: Origem): boolean {
    if (origem !== 'painel' || transicao.permissao === undefined) return true;
    return ator.pode(transicao.permissao);
  }

  private exigirGuards(transicao: Transicao<E, C>, contexto: C): void {
    const recusado = transicao.guards?.find((guard) => !guard.permite(contexto));
    if (recusado) throw new ErroRegra(recusado.codigo);
  }
}
