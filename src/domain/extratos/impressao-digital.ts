import { createHash } from 'node:crypto';
import type { Lancamento } from './leitor-de-extrato.js';
import { normalizarDescricao } from './normalizador-de-descricao.js';

/**
 * Entra no texto resumido. Mudar a versão, a ordem dos campos ou `normalizarDescricao` muda todas as
 * impressões: o que já foi importado deixaria de ser reconhecido.
 */
const VERSAO = 'v1';

export type DadosDaImpressao = Pick<Lancamento, 'data' | 'valor' | 'descricao' | 'documento'>;

/**
 * A impressão digital da linha na conta (RN-07c): SHA-256, em hexadecimal, de versão, conta, data, centavos
 * com sinal, descrição normalizada e documento. Lançamentos iguais têm a mesma impressão; quem os distingue
 * é a `ocorrencia`, guardada ao lado. O código do banco (FITID) não entra.
 */
export function impressaoDigital(contaId: string, dados: DadosDaImpressao): string {
  const partes = [
    VERSAO,
    contaId,
    dados.data.paraTexto(),
    dados.valor.centavos.toString(),
    normalizarDescricao(dados.descricao),
    dados.documento,
  ];
  return createHash('sha256').update(JSON.stringify(partes), 'utf8').digest('hex');
}
