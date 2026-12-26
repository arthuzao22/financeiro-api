const TAMANHO_DO_CPF = 11;
const TAMANHO_DO_CNPJ = 14;
const CPF = /^\d{11}$/;
const CNPJ = /^[A-Z0-9]{12}\d{2}$/;
/** O CPF num campo do tamanho do CNPJ. */
const CPF_COMPLETADO = /^000\d{11}$/;
const DIGITO = /\d/;

/**
 * Tudo o que pode ser um CPF ou CNPJ na descrição normalizada, com ou sem os espaços que a pontuação deixou.
 * Só inteiro: trecho de um número maior não vale. Não confere os dígitos verificadores, porque serve só para
 * procurar um documento já conhecido.
 */
export function documentosNoTexto(normalizado: string): ReadonlySet<string> {
  const posicoes = Array.from(normalizado.matchAll(/\S/g), ({ index }) => index);
  const compacto = normalizado.replaceAll(' ', '');
  const ehDigito = (posicao: number): boolean => DIGITO.test(normalizado.charAt(posicao));
  const inteiro = (inicio: number, tamanho: number): string => {
    const [primeira = 0, ultima = 0] = [posicoes[inicio], posicoes[inicio + tamanho - 1]];
    const cortado = ehDigito(primeira - 1) || !ehDigito(ultima) || ehDigito(ultima + 1);
    return cortado ? '' : compacto.slice(inicio, inicio + tamanho);
  };
  const documentos = new Set<string>();
  for (let inicio = 0; inicio + TAMANHO_DO_CPF <= compacto.length; inicio += 1) {
    const curto = inteiro(inicio, TAMANHO_DO_CPF);
    const longo = inteiro(inicio, TAMANHO_DO_CNPJ);
    if (CPF.test(curto)) documentos.add(curto);
    if (CNPJ.test(longo)) documentos.add(longo);
    if (CPF_COMPLETADO.test(longo)) documentos.add(longo.slice(-TAMANHO_DO_CPF));
  }
  return documentos;
}
