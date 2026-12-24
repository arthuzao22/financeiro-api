import type { Ator } from '../../../domain/permissoes/ator.js';
import type { PlanoDeEdicao } from '../../../domain/titulos/edicao-do-titulo.js';
import {
  edicaoConsultaAsRegras,
  efeitoDaEdicaoSensivel,
  SEM_EFEITO,
  type EfeitoDaEdicao,
} from '../../../domain/titulos/efeito-da-edicao.js';
import { maquinaDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { AlcadaService, ResultadoDaAlcada } from '../../aprovacoes/services/alcada.service.js';
import type { SolicitacoesService } from '../../aprovacoes/services/solicitacoes.service.js';
import type { DadosDoTitulo } from '../repositories/titulos.repository.js';

export interface DependenciasDaAlcadaDaEdicao {
  readonly alcada: Pick<AlcadaService, 'regraPara'>;
  readonly solicitacoes: Pick<
    SolicitacoesService,
    'abrir' | 'substituir' | 'dispensar' | 'encerrarExcessos' | 'conferirCoerencia'
  >;
  readonly executor: ExecutorDeTransicao;
}

/** A edição em curso, com o título e as parcelas travados. */
export interface EdicaoNaAlcada {
  readonly tx: Tx;
  readonly ator: Ator;
  readonly requisicao: OrigemRequisicao;
  readonly antes: DadosDoTitulo;
  readonly plano: PlanoDeEdicao;
  /** Algum campo sensível muda (`camposSensiveisAlterados`). */
  readonly sensivel: boolean;
}

/** O que a edição faz com a aprovação, decidido antes de gravar. */
export interface DecisaoDaAlcada {
  readonly alcada: ResultadoDaAlcada;
  readonly efeito: EfeitoDaEdicao;
}

const NAO_CONSULTADA: DecisaoDaAlcada = { alcada: { situacao: null, regra: null }, efeito: SEM_EFEITO };

/**
 * A aprovação do título na edição (S5.4b; RN-10, D60, D61, D64), na transação de quem edita e nesta
 * ordem, que os gatilhos do banco cobram: `decidir` → `encerrarPendente` → título, parcelas e rateio
 * gravados → `concluir`.
 */
export class AlcadaDaEdicaoService {
  constructor(private readonly deps: DependenciasDaAlcadaDaEdicao) {}

  /**
   * A regra é escolhida com o total e o rateio finais (RN-09). Edição não sensível e título rejeitado
   * não consultam regra. Título já em aprovação segue sob as regras mesmo com o módulo desligado.
   */
  async decidir({ tx, ator, antes, plano, sensivel }: EdicaoNaAlcada): Promise<DecisaoDaAlcada> {
    const { tipo, status } = antes;
    if (!sensivel || !edicaoConsultaAsRegras(status)) return NAO_CONSULTADA;
    const alcada = await this.deps.alcada.regraPara(tx, {
      organizacaoId: ator.organizacaoId,
      titulo: { tipo, valorTotal: plano.valorTotal, rateio: plano.rateio?.linhas ?? antes.rateio },
      emAprovacao: status === 'aguardando_aprovacao',
    });
    return { alcada, efeito: efeitoDaEdicaoSensivel(status, alcada.regra !== null) };
  }

  /**
   * Antes de o título mudar: o banco recusa edição sensível com solicitação pendente. Os pedidos de
   * excesso caem em toda edição sensível, mesmo sem regra e no título que nunca passou por aprovação.
   */
  async encerrarPendente(edicao: EdicaoNaAlcada, { efeito }: DecisaoDaAlcada): Promise<void> {
    if (!edicao.sensivel) return;
    const { tx, ator, requisicao, antes } = edicao;
    const daAprovacao = { tituloId: antes.id, ator, requisicao };
    await this.deps.solicitacoes.encerrarExcessos(tx, daAprovacao);
    if (efeito.encerrar !== null) await this.deps.solicitacoes[efeito.encerrar](tx, daAprovacao);
  }

  /**
   * Depois de tudo gravado: solicitação nova → status do título → coerência conferida já. Devolve se
   * mexeu na aprovação (o título precisa ser relido).
   */
  async concluir(edicao: EdicaoNaAlcada, { alcada, efeito }: DecisaoDaAlcada): Promise<boolean> {
    if (efeito === SEM_EFEITO) return false;
    if (efeito.abrir && alcada.regra !== null) {
      const { tx, ator, requisicao, antes } = edicao;
      const { regra } = alcada;
      const abertura = { tituloId: antes.id, regra, motivo: 'alteracao', ator, requisicao } as const;
      await this.deps.solicitacoes.abrir(tx, abertura);
    }
    await this.transicionar(edicao, efeito);
    await this.deps.solicitacoes.conferirCoerencia(edicao.tx);
    return true;
  }

  /** A edição já subiu a versão uma vez; a transição sobe a segunda. */
  private async transicionar(edicao: EdicaoNaAlcada, { transicao }: EfeitoDaEdicao): Promise<void> {
    if (transicao === null) return;
    const { tx, ator, requisicao, antes } = edicao;
    await this.deps.executor.executar(tx, {
      maquina: maquinaDoTitulo,
      alvo: { tabela: 'titulos', id: antes.id },
      versao: antes.versao + 1,
      acao: transicao,
      // Título com baixa não chega aqui: a edição o recusa antes (D54 b).
      contexto: { temBaixas: false },
      ator,
      origem: 'sistema',
      requisicao,
    });
  }
}
