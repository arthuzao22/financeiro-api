import type { MapeamentoCsv } from './mapeamento-csv.js';

export interface ModeloDeMapeamento {
  readonly nome: string;
  readonly config: MapeamentoCsv;
}

/**
 * Ponto de partida para a pessoa ajustar e salvar. Não é o formato de nenhum banco: os modelos por banco saem
 * dos arquivos reais.
 */
export const MODELO_GENERICO: ModeloDeMapeamento = {
  nome: 'Modelo genérico',
  config: {
    separador: ';',
    decimal: 'virgula',
    formatoDaData: 'dd/mm/aaaa',
    linhaDoCabecalho: 1,
    colunaDaData: 'Data',
    colunasDaDescricao: ['Histórico'],
    colunaDoDocumento: null,
    valor: { modo: 'com_sinal', coluna: 'Valor' },
  },
};
