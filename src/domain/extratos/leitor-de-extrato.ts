import type { DataDeNegocio } from '../valores/data-de-negocio.js';
import type { Dinheiro } from '../valores/dinheiro.js';
import type { ContaDoArquivo, ContaEscolhida, SituacaoDaConta } from './conta-do-arquivo.js';
import type { SaldoInformado } from './saldo-informado.js';

/** Por que o arquivo inteiro foi recusado. `linhas_com_erro` vem com a lista de erros. */
export type CodigoDeRecusa =
  | 'arquivo_com_entidades'
  | 'arquivo_grande_demais'
  | 'arquivo_incompleto'
  | 'arquivo_malformado'
  | 'cabecalho_nao_encontrado'
  | 'codificacao_nao_suportada'
  | 'coluna_ausente'
  | 'coluna_repetida'
  | 'correcao_de_lancamento'
  | 'extrato_com_erro_do_banco'
  | 'extrato_de_cartao'
  | 'extrato_sem_conta'
  | 'formato_nao_reconhecido'
  | 'linhas_com_erro'
  | 'linhas_demais'
  | 'marcacao_nao_suportada'
  | 'moeda_nao_suportada'
  | 'sem_lancamentos'
  | 'sinal_nao_confiavel'
  | 'varias_contas_no_arquivo';

export type CodigoDeErroDeLinha =
  | 'aspas_invalidas'
  | 'campo_ausente'
  | 'campo_longo_demais'
  | 'campo_repetido'
  | 'colunas_a_mais'
  | 'colunas_a_menos'
  | 'colunas_demais'
  | 'data_fora_do_limite'
  | 'data_invalida'
  | 'debito_e_credito'
  | 'moeda_nao_suportada'
  | 'sinal_contraditorio'
  | 'valor_fora_do_limite'
  | 'valor_invalido'
  | 'valor_sem_centavos'
  | 'valor_sem_sinal';

export type CampoDoExtrato = 'data' | 'valor' | 'descricao' | 'documento' | 'fitid';

/**
 * Onde está no arquivo. `linha` é a linha do texto, a partir de 1. `posicao` é a ordem do registro, também a
 * partir de 1 e contando os ignorados: distingue os lançamentos do OFX que vem inteiro numa linha só.
 */
export interface LugarNoArquivo {
  readonly linha: number;
  readonly posicao: number;
}

/** Nunca leva o conteúdo do arquivo: o erro vai para a resposta e para o log. */
export interface ErroDeLinha extends LugarNoArquivo {
  readonly codigo: CodigoDeErroDeLinha;
  readonly campo?: CampoDoExtrato;
}

/** `tipo_e_sinal_divergentes`: tipo de saída positivo ou de entrada negativo; vale o sinal do valor. */
export const AVISOS_DO_LANCAMENTO = ['tipo_e_sinal_divergentes'] as const;
export type AvisoDoLancamento = (typeof AVISOS_DO_LANCAMENTO)[number];

export interface Lancamento extends LugarNoArquivo {
  readonly data: DataDeNegocio;
  /** Com sinal: negativo é saída. Nunca zero. */
  readonly valor: Dinheiro;
  /** Como veio no arquivo, sem cortar. Vazia se o banco não informou. */
  readonly descricao: string;
  readonly documento: string | null;
  /** O código do banco (`FITID`). Só o OFX tem. */
  readonly fitid: string | null;
  readonly avisos: readonly AvisoDoLancamento[];
}

export const MOTIVOS_DE_IGNORADA = [
  'antes_do_corte',
  'data_futura',
  'linha_de_saldo',
  'sem_lancamento',
  'valor_zero',
] as const;
export type MotivoDeIgnorada = (typeof MOTIVOS_DE_IGNORADA)[number];

/** O que não entra, sempre com o motivo: nada some calado. */
export interface LinhaIgnorada extends LugarNoArquivo {
  readonly motivo: MotivoDeIgnorada;
  readonly data: DataDeNegocio | null;
  readonly valor: Dinheiro | null;
  readonly descricao: string;
}

export interface ContaDaLeitura {
  readonly situacao: SituacaoDaConta;
  /** A conta de onde saíram os lançamentos; nula se o arquivo não diz. */
  readonly doArquivo: ContaDoArquivo | null;
  /** Contas do mesmo arquivo que não foram lidas. */
  readonly outras: readonly ContaDoArquivo[];
}

export const AVISOS_DO_ARQUIVO = [
  'lancamentos_pendentes',
  'saldo_informado_ilegivel',
  'outras_contas_cortadas',
  'sem_valor_negativo',
] as const;
export type AvisoDoArquivo = (typeof AVISOS_DO_ARQUIVO)[number];

export interface ExtratoLido {
  readonly tipo: 'lido';
  readonly lancamentos: readonly Lancamento[];
  readonly ignoradas: readonly LinhaIgnorada[];
  readonly conta: ContaDaLeitura;
  readonly saldoInformado: SaldoInformado | null;
  readonly avisos: readonly AvisoDoArquivo[];
  /** Quantos o banco ainda não efetivou. Não são importados: virão num extrato posterior. */
  readonly pendentes: number;
}

export interface ArquivoRecusado {
  readonly tipo: 'recusado';
  readonly codigo: CodigoDeRecusa;
  /** Até `MAXIMO_DE_ERROS`; vazia quando o motivo é do arquivo, e não de uma linha. */
  readonly erros: readonly ErroDeLinha[];
}

export type ResultadoDaLeitura = ExtratoLido | ArquivoRecusado;

export interface ContextoDaLeitura {
  /** O dia de hoje no fuso da empresa. */
  readonly hoje: DataDeNegocio;
  /** Data do saldo inicial da conta (D48 b): a linha do próprio dia entra; a anterior, não. */
  readonly corte: DataDeNegocio;
  readonly conta: ContaEscolhida;
}

/** `texto` é o que `textoDoArquivo` devolveu: já decodificado e só com `\n` no fim das linhas. */
export interface LeitorDeExtrato {
  ler(texto: string, contexto: ContextoDaLeitura): ResultadoDaLeitura;
}
