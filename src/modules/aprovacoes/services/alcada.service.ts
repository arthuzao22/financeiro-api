import type { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import { montarRegra, type RegraDeAprovacao } from '../../../domain/aprovacoes/regra-de-aprovacao.js';
import type { LinhaParaAprovacao } from '../../../domain/aprovacoes/titulo-para-aprovacao.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { ModulosDaEmpresaService } from '../../organizacoes/services/modulos-da-empresa.service.js';
import type { AncestraisDosDestinosRepository } from '../repositories/ancestrais-dos-destinos.repository.js';
import type {
  RegraGravada,
  RegrasDeAprovacaoRepository,
} from '../repositories/regras-de-aprovacao.repository.js';
import type { TravaDoModuloRepository } from '../repositories/trava-do-modulo.repository.js';

export interface LinhaNaAlcada {
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
}

export interface TituloNaAlcada {
  readonly tipo: TipoDoTitulo;
  /** Soma das parcelas não canceladas, sem multa, juros nem desconto (RN-09, D61 a). */
  readonly valorTotal: Dinheiro;
  readonly rateio: readonly LinhaNaAlcada[];
}

export interface TituloDaEmpresa {
  readonly organizacaoId: string;
  readonly titulo: TituloNaAlcada;
}

export interface ConsultaDaAlcada extends TituloDaEmpresa {
  /** O título já está em aprovação: as regras valem mesmo com o módulo desligado. */
  readonly emAprovacao: boolean;
}

/** Para quem consulta a alçada de outro módulo não importar o repository. */
export type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';

/** Como a alçada foi resolvida (auditada em `titulo.criar` e `titulo.editar`, RN-18). */
export type SituacaoNaAlcada = 'modulo_desligado' | 'sem_regra' | 'com_regra';

/** A regra vem travada até o fim da transação; `situacao` nula = as regras não foram consultadas. */
export type ResultadoDaAlcada =
  | { readonly situacao: 'com_regra'; readonly regra: RegraGravada }
  | { readonly situacao: Exclude<SituacaoNaAlcada, 'com_regra'> | null; readonly regra: null };

export interface DependenciasDaAlcada {
  readonly trava: Pick<TravaDoModuloRepository, 'compartilhar'>;
  readonly modulos: Pick<ModulosDaEmpresaService, 'contratadosNa'>;
  readonly regras: Pick<RegrasDeAprovacaoRepository, 'travarAtivas'>;
  readonly ancestrais: Pick<AncestraisDosDestinosRepository, 'categorias' | 'centros'>;
  readonly motor: MotorDeAprovacao;
}

const NAO_CONSULTADA: ResultadoDaAlcada = { situacao: null, regra: null };
const MODULO_DESLIGADO: ResultadoDaAlcada = { situacao: 'modulo_desligado', regra: null };
const SEM_REGRA: ResultadoDaAlcada = { situacao: 'sem_regra', regra: null };

const semRepetir = (ids: readonly (string | null)[]): string[] =>
  [...new Set(ids)].filter((id): id is string => id !== null);

/** Falha fechada: dado que as conferências anteriores garantem; sem ele, erro, nunca título sem alçada. */
function exigida<T>(valor: T | undefined, nome: string): T {
  if (valor === undefined) throw new Error(`Alçada: dado ausente na transação (${nome}).`);
  return valor;
}

/**
 * A regra de aprovação que o título precisa cumprir (S5.4; RN-09, D60 e, D61 a), na transação de quem
 * grava o título. Trava compartilhada do módulo → módulos contratados, relidos em outro comando → todas
 * as regras ativas travadas (`FOR SHARE`) e só depois lidas → ancestrais do rateio → motor. A regra
 * mudada antes da trava já aparece; quem quer mudá-la depois espera o título. Regra nova confirmada no
 * meio equivale a título lançado antes dela (D60 f).
 */
export class AlcadaService {
  constructor(private readonly deps: DependenciasDaAlcada) {}

  /** Só o título a pagar consulta as regras (RN-09); sem regra, o título não precisa de aprovação. */
  async regraPara(tx: Tx, consulta: ConsultaDaAlcada): Promise<ResultadoDaAlcada> {
    const { organizacaoId, titulo } = consulta;
    if (titulo.tipo !== 'pagar') return NAO_CONSULTADA;
    await this.deps.trava.compartilhar(tx);
    if (!(await this.sobAsRegras(tx, consulta))) return MODULO_DESLIGADO;
    const regras = await this.deps.regras.travarAtivas(tx, organizacaoId);
    if (regras.length === 0) return SEM_REGRA;
    const escolhida = await this.escolher(tx, consulta, regras.map(montarRegra));
    if (escolhida === null) return SEM_REGRA;
    const gravada = regras.find((regra) => regra.id === escolhida.id);
    return { situacao: 'com_regra', regra: exigida(gravada, 'regra escolhida') };
  }

  /**
   * O módulo de aprovações é **contratado** (não só efetivo por haver título aguardando). Depois de
   * `regraPara`, que segura a trava compartilhada: ninguém desliga o módulo no meio.
   */
  async contratada(tx: Tx, organizacaoId: string): Promise<boolean> {
    return (await this.deps.modulos.contratadosNa(tx, organizacaoId)).tem('aprovacoes');
  }

  /** O título cabe nas condições de `regra`, com os ancestrais de hoje, seja ela uma regra viva ou não. */
  async cabeNa(tx: Tx, consulta: TituloDaEmpresa, regra: RegraDeAprovacao): Promise<boolean> {
    return (await this.escolher(tx, consulta, [regra])) !== null;
  }

  private async escolher(
    tx: Tx,
    consulta: TituloDaEmpresa,
    regras: readonly RegraDeAprovacao[],
  ): Promise<RegraDeAprovacao | null> {
    const { tipo, valorTotal } = consulta.titulo;
    const rateio = await this.comAncestrais(tx, consulta);
    return this.deps.motor.regraPara({ tipo, valorTotal, rateio }, regras);
  }

  private async sobAsRegras(tx: Tx, { organizacaoId, emAprovacao }: ConsultaDaAlcada): Promise<boolean> {
    if (emAprovacao) return true;
    return this.contratada(tx, organizacaoId);
  }

  private async comAncestrais(tx: Tx, consulta: TituloDaEmpresa): Promise<LinhaParaAprovacao[]> {
    const { organizacaoId } = consulta;
    const linhas = consulta.titulo.rateio;
    const categoriaIds = semRepetir(linhas.map((linha) => linha.categoriaId));
    const centroIds = semRepetir(linhas.map((linha) => linha.centroDeCustoId));
    const categorias = await this.deps.ancestrais.categorias(tx, { organizacaoId, ids: categoriaIds });
    const centros = await this.deps.ancestrais.centros(tx, { organizacaoId, ids: centroIds });
    return linhas.map(({ categoriaId, centroDeCustoId }) => ({
      categoriaComAncestrais: exigida(categorias.get(categoriaId), 'categoria do rateio'),
      centroComAncestrais:
        centroDeCustoId === null ? [] : exigida(centros.get(centroDeCustoId), 'centro do rateio'),
    }));
  }
}
