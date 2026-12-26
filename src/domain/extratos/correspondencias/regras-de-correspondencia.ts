import { IndiceDeGravadas } from '../indice-de-gravadas.js';
import type { LinhaGravada } from '../linha-gravada.js';
import { chaveDeDataEValor } from '../linha-lida.js';
import { CodigoReaproveitadoRegra } from './codigo-reaproveitado.regra.js';
import { ComCodigoRegra } from './com-codigo.regra.js';
import type { MotivoDaDuplicidade, RegraDeCorrespondencia, Veredito } from './regra-de-correspondencia.js';
import { SemCodigoRegra, type GravadasPorCodigo } from './sem-codigo.regra.js';

const JA_IMPORTADA: Veredito = { situacao: 'ja_importada', motivo: null };
const possivelDuplicada = (motivo: MotivoDaDuplicidade): Veredito => ({
  situacao: 'possivel_duplicada',
  motivo,
});

const codigoDe = ({ fitid }: LinhaGravada): string => fitid ?? '';
const impressaoDe = (linha: Pick<LinhaGravada, 'impressaoDigital'>): string => linha.impressaoDigital;

type Chave = (gravada: LinhaGravada) => string;

interface Indices {
  readonly comCodigoPor: (chave: Chave) => IndiceDeGravadas;
  readonly todasPor: (chave: Chave) => GravadasPorCodigo;
}

function indicesDe(gravadas: readonly LinhaGravada[]): Indices {
  const usadas = new Set<LinhaGravada>();
  const comCodigo = gravadas.filter(({ fitid }) => fitid !== null);
  const semCodigo = gravadas.filter(({ fitid }) => fitid === null);
  const comCodigoPor = (chave: Chave): IndiceDeGravadas => new IndiceDeGravadas(comCodigo, chave, usadas);
  return {
    comCodigoPor,
    todasPor: (chave) => ({
      comCodigo: comCodigoPor(chave),
      semCodigo: new IndiceDeGravadas(semCodigo, chave, usadas),
    }),
  };
}

/**
 * Os passos 1 a 5 da classificação, na ordem em que valem. Cada um passa pelo arquivo inteiro antes do
 * seguinte: uma linha só parecida não toma a gravada de uma linha igual que vem depois.
 */
export function regrasDeCorrespondencia(
  gravadas: readonly LinhaGravada[],
): readonly RegraDeCorrespondencia[] {
  const { comCodigoPor, todasPor } = indicesDe(gravadas);
  return [
    new ComCodigoRegra(
      JA_IMPORTADA,
      comCodigoPor((gravada) => `${chaveDeDataEValor(gravada)}|${codigoDe(gravada)}`),
      ({ lancamento }, fitid) => `${chaveDeDataEValor(lancamento)}|${fitid}`,
    ),
    new SemCodigoRegra(JA_IMPORTADA, todasPor(impressaoDe), impressaoDe),
    new CodigoReaproveitadoRegra(gravadas),
    new ComCodigoRegra(
      possivelDuplicada('mesmo_conteudo_com_outro_codigo'),
      comCodigoPor(impressaoDe),
      impressaoDe,
    ),
    new SemCodigoRegra(
      possivelDuplicada('mesma_data_e_valor'),
      todasPor(chaveDeDataEValor),
      ({ lancamento }) => chaveDeDataEValor(lancamento),
    ),
  ];
}
