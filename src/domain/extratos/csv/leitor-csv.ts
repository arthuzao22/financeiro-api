import { ColetorDaLeitura } from '../coletor-da-leitura.js';
import type {
  AvisoDoArquivo,
  ContextoDaLeitura,
  ExtratoLido,
  LeitorDeExtrato,
  ResultadoDaLeitura,
} from '../leitor-de-extrato.js';
import { comRecusa, RecusaDoArquivo } from '../recusa-do-arquivo.js';
import { LeitorDeLinhaCsv } from './leitor-de-linha-csv.js';
import { LinhasDoCsv, type LinhaDoCsv } from './linhas-do-csv.js';
import { ColunasDoCsv, type MapeamentoCsv } from './mapeamento-csv.js';

/** O CSV não traz a conta nem o saldo de forma padronizada. */
const SEM_CONTA_NEM_SALDO = {
  conta: { situacao: 'nao_informada', doArquivo: null, outras: [] },
  saldoInformado: null,
  pendentes: 0,
} as const;

/**
 * Coluna única com sinal e nenhuma saída no arquivo: pode ser um extrato só de entradas, ou um banco que põe
 * `D` ou `C` numa coluna que o mapeamento não tem, e aí toda saída entraria como entrada. A pessoa confere.
 */
function avisosDoSinal({ valor }: MapeamentoCsv, { lancamentos }: ExtratoLido): AvisoDoArquivo[] {
  const temSaida = lancamentos.some((lancamento) => lancamento.valor.ehNegativo());
  return valor.modo === 'com_sinal' && lancamentos.length > 0 && !temSaida ? ['sem_valor_negativo'] : [];
}

/** Extrato em CSV, lido pelo mapeamento que a pessoa escolheu. */
export class LeitorCsv implements LeitorDeExtrato {
  constructor(private readonly mapeamento: MapeamentoCsv) {}

  ler(texto: string, contexto: ContextoDaLeitura): ResultadoDaLeitura {
    return comRecusa(() => this.lerRegistros(texto, new ColetorDaLeitura(contexto)));
  }

  private lerRegistros(texto: string, coletor: ColetorDaLeitura): ExtratoLido {
    const registros = new LinhasDoCsv(texto, this.mapeamento.separador).ler();
    const colunas = this.lerCabecalho(registros, coletor);
    const leitor = new LeitorDeLinhaCsv(this.mapeamento, colunas, coletor);
    for (let atual = registros.next(); atual.done !== true; atual = registros.next()) leitor.ler(atual.value);
    const lido = coletor.encerrar({ ...SEM_CONTA_NEM_SALDO, avisos: [] });
    return { ...lido, avisos: avisosDoSinal(this.mapeamento, lido) };
  }

  /** Anda até o cabeçalho. O que vem antes dele, e ele próprio, ficam nas ignoradas. */
  private lerCabecalho(registros: Generator<LinhaDoCsv>, coletor: ColetorDaLeitura): ColunasDoCsv {
    const { linhaDoCabecalho } = this.mapeamento;
    for (let atual = registros.next(); atual.done !== true; atual = registros.next()) {
      const { linha, posicao, celulas } = atual.value;
      if (linha > linhaDoCabecalho) break;
      const descricao = celulas.join(' ').trim();
      coletor.ignorar({ linha, posicao, motivo: 'sem_lancamento', data: null, valor: null, descricao });
      if (linha === linhaDoCabecalho) return ColunasDoCsv.doCabecalho(celulas, this.mapeamento);
    }
    throw new RecusaDoArquivo('cabecalho_nao_encontrado');
  }
}
