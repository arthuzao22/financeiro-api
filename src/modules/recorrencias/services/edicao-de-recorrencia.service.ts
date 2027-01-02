import type { Ator } from '../../../domain/permissoes/ator.js';
import {
  type PlanoDaEdicaoDaRecorrencia,
  planejarEdicaoDaRecorrencia,
} from '../../../domain/recorrencias/edicao-da-recorrencia.js';
import {
  descontoAumentou,
  pulouCobranca,
} from '../../../domain/recorrencias/justificativa-da-recorrencia.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Logger } from '../../../infra/logger.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ConferenciaDeReferenciasService } from '../../titulos/services/conferencia-de-referencias.service.js';
import type { RecorrenciaDto, RecorrenciaMapper } from '../mappers/recorrencia.mapper.js';
import type { ChaveDaRecorrencia } from '../repositories/recorrencias.repository.js';
import type { EntradaEditarRecorrencia } from '../validators/editar-recorrencia.validator.js';
import { exigirGravada, gravandoSemCorrida } from './conflitos-da-recorrencia.js';
import type { EscritaEmRecorrenciaService } from './escrita-em-recorrencia.service.js';
import { justificativaDaMudanca, type MotivoDaJustificativa } from './justificativa-da-mudanca.js';
import type { RecorrenciaCompleta, RepositoriosDaRecorrencia } from './leitura-de-recorrencias.js';
import type { PedidoDeGeracao } from './pedido-de-geracao.js';
import { retratoDaEdicao } from './retratos-da-recorrencia.js';
import type { VisaoDeRecorrencias, VisaoNaEmpresa } from './visao-de-recorrencias.js';

export interface DependenciasDaEdicao extends RepositoriosDaRecorrencia {
  readonly banco: Banco;
  readonly escrita: EscritaEmRecorrenciaService;
  /** Pessoa → categorias → centros → conta: a ordem das travas, depois da recorrência. */
  readonly referencias: Pick<ConferenciaDeReferenciasService, 'conferirTroca'>;
  readonly visao: VisaoDeRecorrencias;
  /** Gera na hora, em segundo plano, o que a escrita deixou no prazo (D117 i). */
  readonly geracao: Pick<PedidoDeGeracao, 'pedir'>;
  readonly mapper: RecorrenciaMapper;
  readonly logger: Pick<Logger, 'warn'>;
  readonly novoId: () => string;
}

export interface PedidoDeEdicao {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaEditarRecorrencia;
  readonly origem: OrigemRequisicao;
}

/** A edição com a recorrência travada e o plano pronto. */
interface EmCurso {
  readonly tx: Tx;
  readonly pedido: PedidoDeEdicao;
  readonly chave: ChaveDaRecorrencia;
  readonly antes: RecorrenciaCompleta;
  readonly plano: PlanoDaEdicaoDaRecorrencia;
  readonly visao: VisaoNaEmpresa;
}

/** O que a edição tira do que o cliente vai dever (D118 g, D121 f). */
function motivosDa({ antes, plano }: EmCurso): MotivoDaJustificativa[] {
  const aumentou = descontoAumentou(antes.tipo, antes.encargos, plano.campos.encargos);
  return [
    ...(aumentou ? (['desconto_criado_ou_aumentado'] as const) : []),
    ...(plano.voltaAValorMenor ? (['valor_reduzido'] as const) : []),
    ...(pulouCobranca(antes.tipo, plano.puladas) ? (['datas_puladas'] as const) : []),
  ];
}

/**
 * Edição da recorrência (S8.3b, D118), numa transação: trava, versão e status → plano puro (422; sem mudança
 * devolve a atual sem gravar) → justificativa (422) → referências novas (422) → recorrência com o editor →
 * rateio → valor do início novo → auditoria → pedido de geração. Nesta ordem: o banco recusa rateio e valor antes do editor.
 */
export class EdicaoDeRecorrenciaService {
  constructor(private readonly deps: DependenciasDaEdicao) {}

  async editar(pedido: PedidoDeEdicao): Promise<RecorrenciaDto> {
    const { ator, entrada } = pedido;
    const chave = { organizacaoId: ator.organizacaoId, id: pedido.id };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const antes = await this.deps.escrita.travar(tx, chave, entrada.versao);
      const visao = await this.deps.visao.de(tx, ator);
      const plano = planejarEdicaoDaRecorrencia(antes, entrada, visao.hoje);
      const depois = plano === null ? antes : await this.aplicar({ tx, pedido, chave, antes, plano, visao });
      return this.deps.mapper.paraDto(depois, visao);
    });
  }

  private async aplicar(emCurso: EmCurso): Promise<RecorrenciaCompleta> {
    const { tx, pedido, chave, antes, plano } = emCurso;
    const justificativa = justificativaDaMudanca(motivosDa(emCurso), pedido.entrada.justificativa);
    await this.deps.referencias.conferirTroca(tx, {
      antes: { pessoaId: antes.pessoa.id, rateio: antes.rateio, contaPrevistaId: antes.contaPrevistaId },
      depois: { ...plano.campos, organizacaoId: chave.organizacaoId },
    });
    const gravacao = { logger: this.deps.logger, recorrenciaId: antes.id };
    await gravandoSemCorrida(gravacao, async () => this.gravar(emCurso));
    const depois = await this.deps.escrita.reler(tx, chave);
    await this.deps.escrita.auditar(tx, {
      ator: pedido.ator,
      origem: pedido.origem,
      acao: 'recorrencia.editar',
      id: antes.id,
      ...retratoDaEdicao({ antes, depois, puladas: plano.puladas, justificativa }),
    });
    await this.deps.geracao.pedir(tx, depois, emCurso.visao);
    return depois;
  }

  private async gravar({ tx, pedido, chave, antes, plano }: EmCurso): Promise<void> {
    const { usuarioId } = pedido.ator.noBanco();
    const gravou = await this.deps.recorrencias.atualizar(tx, {
      chave,
      versaoLida: antes.versao,
      campos: plano.campos,
      proximaData: plano.proximaData,
      editorSensivel: plano.sensivel ? usuarioId : null,
      limpaBloqueio: plano.limpaBloqueio,
    });
    exigirGravada(gravou);
    if (plano.alterados.includes('rateio')) {
      await this.deps.rateios.apagarDa(tx, chave);
      await this.deps.rateios.inserirLote(tx, chave, plano.campos.rateio);
    }
    if (plano.valorDoInicio === null) return;
    await this.deps.valores.inserir(tx, {
      ...plano.valorDoInicio,
      id: this.deps.novoId(),
      organizacaoId: chave.organizacaoId,
      recorrenciaId: chave.id,
      criadoPor: usuarioId,
    });
  }
}
