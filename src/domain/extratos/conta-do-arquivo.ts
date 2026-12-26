/** A conta como o arquivo a escreve; `null` no que ele não informa. */
export interface ContaDoArquivo {
  readonly banco: string | null;
  readonly agencia: string | null;
  readonly numero: string;
}

/** A conta financeira em que a pessoa está importando. */
export interface ContaEscolhida {
  readonly agencia: string | null;
  readonly numero: string | null;
}

/** `diverge` pede confirmação de quem importa (D98). */
export type SituacaoDaConta = 'confere' | 'diverge' | 'nao_informada';

/** O X depois de um número só existe como dígito verificador (o de `12345-6 CX` não é). */
const X_VERIFICADOR = /\d\s?[-/]?\s?X$/i;
/** Com hífen ou barra antes do último dígito. */
const DIGITO_SEPARADO = /[-/]\s?\d$/;
/** Agência menor que isto casaria com o começo de muitas contas: não basta para dizer que confere. */
const MINIMO_DA_AGENCIA_COLADA = 3;

const temVerificador = (texto: string): boolean =>
  X_VERIFICADOR.test(texto.trim()) || DIGITO_SEPARADO.test(texto.trim());

/** Os dígitos, com os zeros da frente, e o X do verificador, se terminar nele. Sem dígito nenhum, vazio. */
function digitosCrus(texto: string | null): string {
  const digitos = (texto ?? '').replace(/\D/g, '');
  return X_VERIFICADOR.test((texto ?? '').trim()) ? `${digitos}X` : digitos;
}

const semZeros = (digitos: string): string => digitos.replace(/^0+/, '');

/** O número da conta para comparar: só dígitos (e o X final), sem zeros à esquerda. */
export const identificadorDaConta = (texto: string | null): string => semZeros(digitosCrus(texto));

/** `curta` é `longa` sem o dígito verificador. Se `curta` já tem o seu, os dois teriam de ser iguais. */
function semVerificador(longa: string, curta: string): boolean {
  if (temVerificador(curta)) return false;
  return identificadorDaConta(longa).slice(0, -1) === identificadorDaConta(curta);
}

function mesmoNumero(uma: string, outra: string): boolean {
  if (identificadorDaConta(uma) === identificadorDaConta(outra)) return true;
  return semVerificador(uma, outra) || semVerificador(outra, uma);
}

/**
 * A agência vem grudada na frente do número, com ou sem o verificador dela. Conta com os zeros: sem eles, a
 * agência 0001 seria só "1" e casaria com qualquer conta que comece por 1.
 */
function comAgenciaColada(doArquivo: string, agencia: string | null, numero: string): boolean {
  const crus = digitosCrus(doArquivo);
  const [semDigito = ''] = (agencia ?? '').split(/[-/]/);
  if (digitosCrus(semDigito).length < MINIMO_DA_AGENCIA_COLADA) return false;
  return [agencia, semDigito]
    .map(digitosCrus)
    .filter((prefixo) => crus.startsWith(prefixo))
    .some((prefixo) => semZeros(crus.slice(prefixo.length)) === identificadorDaConta(numero));
}

export function compararConta(doArquivo: ContaDoArquivo | null, escolhida: ContaEscolhida): SituacaoDaConta {
  const noArquivo = doArquivo?.numero ?? '';
  const numero = escolhida.numero ?? '';
  if (identificadorDaConta(noArquivo) === '' || identificadorDaConta(numero) === '') return 'nao_informada';
  const confere = mesmoNumero(noArquivo, numero) || comAgenciaColada(noArquivo, escolhida.agencia, numero);
  return confere ? 'confere' : 'diverge';
}
