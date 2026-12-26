import { ContadorDeOcorrencias } from './contador-de-ocorrencias.js';
import type { RegraDeCorrespondencia, Veredito } from './correspondencias/regra-de-correspondencia.js';
import { regrasDeCorrespondencia } from './correspondencias/regras-de-correspondencia.js';
import type { Lancamento } from './leitor-de-extrato.js';
import type { LinhaGravada } from './linha-gravada.js';
import { prepararLinhas, type LinhaLida } from './linha-lida.js';

export interface PedidoDeClassificacao {
  readonly contaId: string;
  /** Na ordem do arquivo. */
  readonly lancamentos: readonly Lancamento[];
  /** Todas as que valem na conta, e não só as do período: o banco reaproveita códigos antigos. */
  readonly gravadas: readonly LinhaGravada[];
}

export interface LinhaClassificada extends Veredito {
  readonly lancamento: Lancamento;
  /** O código a gravar: nulo se ausente, repetido no arquivo ou já usado por outra linha da conta. */
  readonly fitid: string | null;
  readonly impressaoDigital: string;
  /** Na `ja_importada`, a da linha gravada; nas outras, a que a linha terá se for aceita. */
  readonly ocorrencia: number;
}

interface Par {
  readonly veredito: Veredito;
  readonly gravada: LinhaGravada;
}

const NOVA: Veredito = { situacao: 'nova', motivo: null };

/**
 * Compara as linhas do arquivo com as gravadas na conta (RN-07c). Cada gravada casa com no máximo uma linha;
 * o código reaproveitado (passo 3) não a ocupa.
 * Passos 1 a 5 em `regrasDeCorrespondencia`; 6, repetida no próprio arquivo; 7, o resto é nova.
 */
export class ClassificadorDeLinhas {
  private readonly linhas: readonly LinhaLida[];
  private readonly pares = new Map<LinhaLida, Par>();
  private readonly ocorrencias: ContadorDeOcorrencias;
  private readonly fitidsGravados: ReadonlySet<string | null>;
  /** Por chave no arquivo: todas as vistas até aqui têm código do banco? */
  private readonly vistasNoArquivo = new Map<string, boolean>();

  private constructor({ contaId, lancamentos, gravadas }: PedidoDeClassificacao) {
    this.linhas = prepararLinhas(contaId, lancamentos);
    this.ocorrencias = new ContadorDeOcorrencias(gravadas);
    this.fitidsGravados = new Set(gravadas.map(({ fitid }) => fitid));
    for (const regra of regrasDeCorrespondencia(gravadas)) this.aplicar(regra);
  }

  /** Uma `LinhaClassificada` por lançamento, na mesma ordem. */
  static classificar(pedido: PedidoDeClassificacao): readonly LinhaClassificada[] {
    const classificador = new ClassificadorDeLinhas(pedido);
    return classificador.linhas.map((linha) => classificador.concluir(linha));
  }

  private aplicar(regra: RegraDeCorrespondencia): void {
    for (const linha of this.linhas) {
      const gravada = this.pares.has(linha) ? null : regra.casar(linha);
      if (gravada !== null) this.pares.set(linha, { veredito: regra.veredito, gravada });
    }
  }

  private concluir(linha: LinhaLida): LinhaClassificada {
    const { lancamento, impressaoDigital, fitid } = linha;
    const par = this.pares.get(linha);
    const noArquivo = this.vereditoNoArquivo(linha);
    const comum = { lancamento, impressaoDigital, ...(par?.veredito ?? noArquivo) };
    if (par !== undefined && comum.situacao === 'ja_importada') {
      return { ...comum, fitid, ocorrencia: par.gravada.ocorrencia };
    }
    return {
      ...comum,
      fitid: this.fitidsGravados.has(fitid) ? null : fitid,
      ocorrencia: this.ocorrencias.proxima(impressaoDigital),
    };
  }

  /** A primeira do arquivo é nova; as iguais que vêm depois, possíveis duplicadas. */
  private vereditoNoArquivo({ chaveNoArquivo, fitid }: LinhaLida): Veredito {
    const anterioresComCodigo = this.vistasNoArquivo.get(chaveNoArquivo);
    const todasComCodigo = fitid !== null && anterioresComCodigo !== false;
    this.vistasNoArquivo.set(chaveNoArquivo, todasComCodigo);
    if (anterioresComCodigo === undefined) return NOVA;
    const motivo = todasComCodigo ? 'repetida_com_outro_codigo' : 'repetida_no_arquivo';
    return { situacao: 'possivel_duplicada', motivo };
  }
}
