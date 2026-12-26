import type {
  CampoDoExtrato,
  CodigoDeErroDeLinha,
  ContextoDaLeitura,
  ErroDeLinha,
  ExtratoLido,
  Lancamento,
  LinhaIgnorada,
  LugarNoArquivo,
  MotivoDeIgnorada,
} from './leitor-de-extrato.js';
import { MAXIMO_DE_ERROS, MAXIMO_DE_LANCAMENTOS } from './limites-da-leitura.js';
import { ehLinhaDeSaldo } from './linha-de-saldo.js';
import { RecusaDoArquivo } from './recusa-do-arquivo.js';

/** Junta o que os leitores acham e aplica o que vale para os dois formatos: ignorar, contar e recusar. */
export class ColetorDaLeitura {
  private readonly lancamentos: Lancamento[] = [];
  private readonly ignoradas: LinhaIgnorada[] = [];
  private readonly erros: ErroDeLinha[] = [];

  constructor(private readonly contexto: ContextoDaLeitura) {}

  /** O campo lido, ou `null` depois de anotar o erro. */
  campo<T extends object>(
    lido: T | CodigoDeErroDeLinha,
    lugar: LugarNoArquivo,
    campo: CampoDoExtrato,
  ): T | null {
    if (typeof lido !== 'string') return lido;
    this.anotarErro({ linha: lugar.linha, posicao: lugar.posicao, codigo: lido, campo });
    return null;
  }

  anotarErro(erro: ErroDeLinha): void {
    if (this.erros.length < MAXIMO_DE_ERROS) this.erros.push(erro);
  }

  /** O lançamento entra, ou vai para as ignoradas com o motivo. */
  registrar(lancamento: Lancamento): void {
    const motivo = this.motivoParaIgnorar(lancamento);
    if (motivo === null) {
      this.lancamentos.push(lancamento);
      this.exigirQueCaiba(this.lancamentos.length);
      return;
    }
    const { linha, posicao, data, valor, descricao } = lancamento;
    this.ignorar({ linha, posicao, motivo, data, valor, descricao });
  }

  ignorar(linha: LinhaIgnorada): void {
    this.ignoradas.push(linha);
    this.exigirQueCaiba(this.ignoradas.length);
  }

  recusarSeHouverErros(): void {
    if (this.erros.length > 0) throw new RecusaDoArquivo('linhas_com_erro', this.erros);
  }

  encerrar(resto: Pick<ExtratoLido, 'conta' | 'saldoInformado' | 'avisos' | 'pendentes'>): ExtratoLido {
    this.recusarSeHouverErros();
    const soTexto = this.ignoradas.every(({ motivo }) => motivo === 'sem_lancamento');
    if (this.lancamentos.length === 0 && soTexto) throw new RecusaDoArquivo('sem_lancamentos');
    return { tipo: 'lido', lancamentos: this.lancamentos, ignoradas: this.ignoradas, ...resto };
  }

  private motivoParaIgnorar({ descricao, valor, data }: Lancamento): MotivoDeIgnorada | null {
    if (ehLinhaDeSaldo(descricao)) return 'linha_de_saldo';
    if (valor.ehZero()) return 'valor_zero';
    if (data.menorQue(this.contexto.corte)) return 'antes_do_corte';
    return data.maiorQue(this.contexto.hoje) ? 'data_futura' : null;
  }

  private exigirQueCaiba(quantidade: number): void {
    if (quantidade > MAXIMO_DE_LANCAMENTOS) throw new RecusaDoArquivo('linhas_demais');
  }
}
