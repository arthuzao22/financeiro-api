import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import { Dinheiro } from '../valores/dinheiro.js';
import { dvConfere, type CalculoDeDv } from './digitos-verificadores.js';
import {
  IDENTIFICADORES_DE_ARRECADACAO,
  POSICAO_DO_IDENTIFICADOR,
} from './identificadores-de-arrecadacao.js';
import { recusarLinha, type DadosDaLinha, type LeitorDeLinha } from './dados-da-linha.js';

const PRODUTO_ARRECADACAO = '8';
const TAMANHO_DO_BLOCO = 12;
const DADOS_DO_BLOCO = 11;
const BLOCOS = 4;
const DV_GERAL = 3;
const INICIO_DO_VALOR = 4;
const FIM_DO_VALOR = 15;

function blocos(linha: string): string[] {
  return Array.from({ length: BLOCOS }, (_, indice) =>
    linha.slice(indice * TAMANHO_DO_BLOCO, (indice + 1) * TAMANHO_DO_BLOCO),
  );
}

function exigirDigitosVerificadores(linha: string, calculo: CalculoDeDv): string {
  const conferem = blocos(linha).every((bloco) =>
    dvConfere(calculo, bloco.slice(0, DADOS_DO_BLOCO), bloco.charAt(DADOS_DO_BLOCO)),
  );
  if (!conferem) recusarLinha('dv_do_bloco');
  const codigo = blocos(linha)
    .map((bloco) => bloco.slice(0, DADOS_DO_BLOCO))
    .join('');
  const semDv = `${codigo.slice(0, DV_GERAL)}${codigo.slice(DV_GERAL + 1)}`;
  if (!dvConfere(calculo, semDv, codigo.charAt(DV_GERAL))) recusarLinha('dv_geral');
  return codigo;
}

/**
 * Arrecadação / concessionária (48 dígitos, D50 d): 1º dígito 8; 4 blocos de 11 + DV; DV geral na
 * posição 4 do código de barras. Sem banco e sem vencimento.
 */
export const leitorDeArrecadacao: LeitorDeLinha = {
  ler(linha: string, _hoje: DataDeNegocio): DadosDaLinha {
    if (!linha.startsWith(PRODUTO_ARRECADACAO)) recusarLinha('produto');
    const identificador = IDENTIFICADORES_DE_ARRECADACAO[linha.charAt(POSICAO_DO_IDENTIFICADOR)];
    if (identificador === undefined) return recusarLinha('identificador_de_valor');
    const codigo = exigirDigitosVerificadores(linha, identificador.calculo);
    const valor = Dinheiro.deCentavos(BigInt(codigo.slice(INICIO_DO_VALOR, FIM_DO_VALOR)));
    const temValor = identificador.valorEfetivo && !valor.ehZero();
    return { tipo: 'arrecadacao', banco: null, valor: temValor ? valor : null, vencimento: null };
  },
};
