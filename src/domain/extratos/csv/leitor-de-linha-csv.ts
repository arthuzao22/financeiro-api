import type { ColetorDaLeitura } from '../coletor-da-leitura.js';
import { dataDoCsv, type DataLida } from '../data-do-extrato.js';
import { documentoDoExtrato } from '../documento-do-extrato.js';
import type { MotivoDeIgnorada } from '../leitor-de-extrato.js';
import { ehLinhaDeSaldo } from '../linha-de-saldo.js';
import { normalizarDescricao } from '../normalizador-de-descricao.js';
import type { ValorLido } from '../valor-do-extrato.js';
import type { LinhaDoCsv } from './linhas-do-csv.js';
import { leitorDeValor, type ColunasDoCsv, type MapeamentoCsv } from './mapeamento-csv.js';
import { formaDoValor, type Celula, type FormaDoValor, type LeitorDeValor } from './valor-do-csv.js';

/** Dia, mês (número ou nome) e ano, em qualquer ordem e formato, com ou sem hora depois. */
const COMECA_COM_DATA = /^\d{1,4}[/. -](?:\d{1,2}|\p{L}{3,9})[/. -]\d{2,4}(?!\d)/u;
/** Só dia e mês, ou tudo junto. Fora da coluna da data, é mais provável ser um documento. */
const DATA_CURTA = /^(?:\d{1,4}[/.-]\d|\d{6,8}$)/;
const pareceData = (texto: string): boolean => COMECA_COM_DATA.test(texto) || DATA_CURTA.test(texto);
/** Palavra inteira: "TOTALPASS" é um fornecedor. */
const COMECA_COM_TOTAL = /^TOTAL(?: |$)/;

interface LinhaAberta extends LinhaDoCsv {
  readonly celula: Celula;
  readonly textoDaData: string;
  readonly descricao: string;
  readonly semValor: boolean;
}

const legivel = <T extends object>(lido: T | string): T | null => (typeof lido === 'string' ? null : lido);

/** Uma linha depois do cabeçalho: lançamento, ignorada com motivo ou erro. */
export class LeitorDeLinhaCsv {
  private readonly forma: FormaDoValor;
  private readonly lerValor: LeitorDeValor;

  constructor(
    private readonly mapeamento: MapeamentoCsv,
    private readonly colunas: ColunasDoCsv,
    private readonly coletor: ColetorDaLeitura,
  ) {
    this.forma = formaDoValor(mapeamento.valor);
    this.lerValor = leitorDeValor(mapeamento);
  }

  ler(linha: LinhaDoCsv): void {
    const deslocada = linha.celulas.some((celula) => COMECA_COM_DATA.test(celula))
      ? this.colunas.deslocamento(linha.celulas)
      : null;
    if (deslocada !== null) {
      this.coletor.anotarErro({ linha: linha.linha, posicao: linha.posicao, codigo: deslocada });
      return;
    }
    const aberta = this.abrir(linha);
    const motivo = this.motivoParaIgnorar(aberta);
    if (motivo === null) this.registrar(aberta);
    else this.ignorar(aberta, motivo);
  }

  private abrir(linha: LinhaDoCsv): LinhaAberta {
    const celula: Celula = (coluna) => this.colunas.celula(linha.celulas, coluna);
    const { colunaDaData, colunasDaDescricao } = this.mapeamento;
    return {
      ...linha,
      celula,
      textoDaData: celula(colunaDaData),
      descricao: colunasDaDescricao
        .map(celula)
        .filter((texto) => texto !== '')
        .join(' '),
      semValor: this.forma.colunasDeValor.every((coluna) => celula(coluna) === ''),
    };
  }

  /**
   * O rodapé pode escrever o texto dele na coluna da data. Com valor, só o de saldo ou total: qualquer outro
   * texto ali é uma data que não se leu.
   */
  private motivoParaIgnorar(aberta: LinhaAberta): MotivoDeIgnorada | null {
    const { descricao, textoDaData, semValor } = aberta;
    const dataIlegivel = textoDaData !== '' && typeof this.data(aberta) === 'string';
    const textos = dataIlegivel && !semValor ? [textoDaData] : [descricao, textoDaData];
    if (textos.some(ehLinhaDeSaldo)) return 'linha_de_saldo';
    if (pareceData(textoDaData)) return null;
    const ehTotal = textos.some((texto) => COMECA_COM_TOTAL.test(normalizarDescricao(texto)));
    return semValor || ehTotal ? 'sem_lancamento' : null;
  }

  private registrar(aberta: LinhaAberta): void {
    const { linha, posicao, celula, descricao } = aberta;
    const lugar = { linha, posicao };
    const data = this.coletor.campo(this.data(aberta), lugar, 'data');
    const valor = this.coletor.campo(this.valor(aberta), lugar, 'valor');
    if (data === null || valor === null) return;
    const { colunaDoDocumento } = this.mapeamento;
    const documento = colunaDoDocumento === null ? null : documentoDoExtrato(celula(colunaDoDocumento));
    this.coletor.registrar({ ...lugar, data, valor, descricao, documento, fitid: null, avisos: [] });
  }

  private ignorar(aberta: LinhaAberta, motivo: MotivoDeIgnorada): void {
    const { linha, posicao, celulas, descricao } = aberta;
    this.coletor.ignorar({
      linha,
      posicao,
      motivo,
      data: legivel(this.data(aberta)),
      valor: legivel(this.valor(aberta)),
      descricao: descricao || celulas.join(' ').trim(),
    });
  }

  private data({ textoDaData }: LinhaAberta): DataLida {
    return textoDaData === '' ? 'campo_ausente' : dataDoCsv(textoDaData, this.mapeamento.formatoDaData);
  }

  private valor({ semValor, celula }: LinhaAberta): ValorLido {
    return semValor ? 'campo_ausente' : this.forma.ler(celula, this.lerValor);
  }
}
