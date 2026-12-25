import type { Baixa } from '../../../domain/baixas/baixa.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { cadastroAlteradoNaBaixa } from '../../../domain/titulos/aviso-de-cadastro.js';
import { maquinaDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import { maquinaDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import { ErroConflito, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { TituloDto, TituloMapper } from '../mappers/titulo.mapper.js';
import type {
  DestinoDoRateio,
  ParcelaParaBaixa,
  TituloParaBaixa,
  TituloParaBaixaRepository,
} from '../repositories/titulo-para-baixa.repository.js';
import type { ChaveDoTitulo, TitulosRepository } from '../repositories/titulos.repository.js';

export type { ParcelaParaBaixa, TituloParaBaixa };

export interface DependenciasDoTituloSobBaixa {
  readonly paraBaixa: TituloParaBaixaRepository;
  readonly titulos: TitulosRepository;
  readonly executor: ExecutorDeTransicao;
  readonly mapper: TituloMapper;
}

/** A baixa já lançada no livro, com o título e as parcelas como travados antes dela. */
export interface BaixaNoTitulo {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
  readonly titulo: TituloParaBaixa;
  readonly parcelas: readonly ParcelaParaBaixa[];
  readonly parcela: ParcelaParaBaixa;
  readonly baixa: Pick<Baixa, 'situacao' | 'valorBaixado'>;
}

/** Esta baixa quita a parcela e as outras já estavam quitadas. */
function quitaOTitulo({ parcelas, parcela, baixa }: BaixaNoTitulo): boolean {
  const outras = parcelas.filter(({ id }) => id !== parcela.id);
  return baixa.situacao === 'liquidada' && outras.every(({ status }) => status === 'liquidada');
}

function exigirTitulo(titulo: TituloParaBaixa | null): TituloParaBaixa {
  if (titulo === null) throw new ErroNaoEncontrado('Título');
  return titulo;
}

/** O título e as parcelas como o módulo `baixas` os usa, sempre na transação de quem chama. */
export class TituloSobBaixaService {
  constructor(private readonly deps: DependenciasDoTituloSobBaixa) {}

  /** `FOR NO KEY UPDATE`; inexistente ou de outra empresa → 404. */
  async travar(tx: Tx, chave: ChaveDoTitulo): Promise<TituloParaBaixa> {
    return exigirTitulo(await this.deps.paraBaixa.travarTitulo(tx, chave));
  }

  /** Só leitura, para a prévia (S6.5b); inexistente ou de outra empresa → 404. */
  async ler(tx: Tx, chave: ChaveDoTitulo): Promise<TituloParaBaixa> {
    return exigirTitulo(await this.deps.paraBaixa.lerTitulo(tx, chave));
  }

  /** As não canceladas, `FOR UPDATE` por id. Trave o título antes. */
  async travarParcelas(tx: Tx, chave: ChaveDoTitulo): Promise<ParcelaParaBaixa[]> {
    return this.deps.paraBaixa.travarParcelas(tx, chave);
  }

  /** As não canceladas, só leitura. Leia o título antes: a `versao` dele denuncia a baixa no meio. */
  async lerParcelas(tx: Tx, chave: ChaveDoTitulo): Promise<ParcelaParaBaixa[]> {
    return this.deps.paraBaixa.lerParcelas(tx, chave);
  }

  /**
   * O aviso da baixa e da prévia (D79), com o título já travado ou lido e a pessoa de agora. O título a
   * receber nunca avisa, então nem lê a pessoa.
   */
  async cadastroAlterado(tx: Tx, organizacaoId: string, titulo: TituloParaBaixa): Promise<boolean> {
    if (titulo.tipo === 'receber') return false;
    const chave = { organizacaoId, id: titulo.id };
    const dadosMudaram = await this.deps.paraBaixa.dadosDePagamentoMudaram(tx, chave);
    return cadastroAlteradoNaBaixa({ ...titulo, dadosMudaram });
  }

  /** Categoria e centro de cada linha do rateio, para a alçada (D75). Trave o título antes. */
  async rateioDo(tx: Tx, chave: ChaveDoTitulo): Promise<DestinoDoRateio[]> {
    return this.deps.paraBaixa.destinosDoRateio(tx, chave);
  }

  /** Parcela e depois título, porque `valor_baixado` só sobe com ele aberto. A versão do título sobe uma vez. */
  async aplicar(tx: Tx, aplicada: BaixaNoTitulo): Promise<void> {
    await this.baixarParcela(tx, aplicada);
    if (quitaOTitulo(aplicada)) {
      await this.liquidarTitulo(tx, aplicada);
      return;
    }
    const { ator, titulo } = aplicada;
    const chave = { organizacaoId: ator.organizacaoId, id: titulo.id };
    if (!(await this.deps.titulos.subirVersao(tx, chave, titulo.versao))) {
      throw new ErroConflito('estado_alterado');
    }
  }

  /** O título completo, como as outras rotas o devolvem. */
  async reler(
    tx: Tx,
    { id, ator, hoje }: { id: string; ator: Ator; hoje: DataDeNegocio },
  ): Promise<TituloDto> {
    const dados = await this.deps.titulos.relerTravado(tx, { organizacaoId: ator.organizacaoId, id });
    return this.deps.mapper.paraDto(dados, ator, hoje);
  }

  private async baixarParcela(tx: Tx, { ator, origem, parcela, baixa }: BaixaNoTitulo): Promise<void> {
    await this.deps.executor.executar(tx, {
      maquina: maquinaDaParcela,
      alvo: { tabela: 'parcelas', id: parcela.id },
      versao: parcela.versao,
      acao: baixa.situacao === 'liquidada' ? 'liquidar' : 'baixar_parcial',
      contexto: null,
      ator,
      origem: 'sistema',
      requisicao: origem,
      campos: { valor_baixado: baixa.valorBaixado.paraDecimal() },
    });
  }

  private async liquidarTitulo(tx: Tx, { ator, origem, titulo }: BaixaNoTitulo): Promise<void> {
    await this.deps.executor.executar(tx, {
      maquina: maquinaDoTitulo,
      alvo: { tabela: 'titulos', id: titulo.id },
      versao: titulo.versao,
      acao: 'liquidar',
      contexto: { temBaixas: true },
      ator,
      origem: 'sistema',
      requisicao: origem,
    });
  }
}
