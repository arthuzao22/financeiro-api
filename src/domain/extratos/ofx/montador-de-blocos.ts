import { MAXIMO_DE_LANCAMENTOS } from '../limites-da-leitura.js';
import { RecusaDoArquivo } from '../recusa-do-arquivo.js';
import { BlocoDoOfx, CAMPOS_POR_BLOCO, type NomeDoBloco } from './bloco-do-ofx.js';
import { marcasDoOfx, type MarcaDoOfx } from './marcas-do-ofx.js';
import { ehReal } from './moeda-do-ofx.js';
import { ConferenteDeTextoSolto } from './texto-solto.js';

/** Folga para as contas, os saldos e a moeda de cada lançamento; protege a memória. */
const BLOCOS_POR_LANCAMENTO = 3;
const MAXIMO_DE_BLOCOS = MAXIMO_DE_LANCAMENTOS * BLOCOS_POR_LANCAMENTO;

/** Efetivado e pendente. */
const LANCAMENTOS: readonly NomeDoBloco[] = ['STMTTRN', 'STMTTRNP'];

const VALOR = 'TRNAMT';
/** Também com prefixo (`X:TRNAMT`), que o leitor não lê. */
const VALOR_DE_LANCAMENTO = /(?:^|:)TRNAMT$/;

const ehBloco = (nome: string): nome is NomeDoBloco => Object.hasOwn(CAMPOS_POR_BLOCO, nome);

/**
 * Junta as marcas nos blocos que o leitor usa. Os campos podem não fechar (1.x), mas os blocos fecham: bloco
 * aberto dentro dele mesmo ou fechado fora de ordem é arquivo malformado. Por isso o aninhamento nunca passa
 * da quantidade de blocos conhecidos, abaixo do limite de 20.
 */
export class MontadorDeBlocos {
  private readonly blocos: BlocoDoOfx[] = [];
  private readonly abertos: BlocoDoOfx[] = [];
  private readonly soltos = new ConferenteDeTextoSolto();
  private lancamentos = 0;

  /** Todos os blocos do arquivo, na ordem em que abrem. */
  static montar(texto: string): readonly BlocoDoOfx[] {
    const montador = new MontadorDeBlocos();
    for (const marca of marcasDoOfx(texto)) montador.receber(marca);
    return montador.encerrar();
  }

  private receber(marca: MarcaDoOfx): void {
    const { tipo, nome, texto } = marca;
    if (tipo === 'abre' && nome === 'CURDEF') this.exigirReal(texto);
    const atual = this.abertos.at(-1);
    // Antes do `<OFX>` vem o cabeçalho, e depois do `</OFX>` pode sobrar qualquer coisa.
    if (atual !== undefined && !this.encerraOArquivo(marca)) this.receberNoBloco(marca, atual);
    if (ehBloco(nome)) this.receberBloco(marca, nome);
  }

  private receberNoBloco(marca: MarcaDoOfx, atual: BlocoDoOfx): void {
    const { tipo, nome, texto, linha } = marca;
    if (tipo !== 'fecha' && VALOR_DE_LANCAMENTO.test(nome)) this.exigirLancamento(nome, atual);
    const ehCampo = atual.usa(nome);
    this.soltos.conferir(marca, ehCampo);
    if (ehCampo && tipo === 'abre') atual.guardar(nome, { texto, linha });
  }

  /** Valor com prefixo, ou em bloco que o leitor não conhece, sumiria calado: recusa. */
  private exigirLancamento(nome: string, atual: BlocoDoOfx): void {
    if (nome !== VALOR || !LANCAMENTOS.includes(atual.nome)) throw new RecusaDoArquivo('arquivo_malformado');
  }

  private receberBloco({ tipo, texto, linha }: MarcaDoOfx, nome: NomeDoBloco): void {
    if (tipo === 'fecha') this.fechar(nome);
    if (tipo !== 'abre') return;
    if (texto !== '') throw new RecusaDoArquivo('arquivo_malformado');
    this.abrir(new BlocoDoOfx(nome, linha));
  }

  private encerraOArquivo({ tipo, nome }: MarcaDoOfx): boolean {
    return tipo === 'fecha' && nome === 'OFX' && this.abertos.length === 1;
  }

  /** Vale para o arquivo inteiro, até para a conta que não vai ser lida. Sem `CURDEF`, vale o real. */
  private exigirReal(moeda: string): void {
    if (moeda !== '' && !ehReal(moeda)) throw new RecusaDoArquivo('moeda_nao_suportada');
  }

  private abrir(bloco: BlocoDoOfx): void {
    if (bloco.nome === 'CCSTMTRS') throw new RecusaDoArquivo('extrato_de_cartao');
    if (this.abertos.some(({ nome }) => nome === bloco.nome)) throw new RecusaDoArquivo('arquivo_malformado');
    const pai = this.abertos.at(-1);
    if (LANCAMENTOS.includes(bloco.nome)) this.contarLancamento(pai);
    pai?.filhos.push(bloco);
    this.abertos.push(bloco);
    this.blocos.push(bloco);
    if (this.blocos.length > MAXIMO_DE_BLOCOS) throw new RecusaDoArquivo('linhas_demais');
  }

  /** Lançamento fora de um extrato bancário ficaria de fora sem ninguém saber: recusa. */
  private contarLancamento(pai: BlocoDoOfx | undefined): void {
    if (pai?.nome !== 'STMTRS') throw new RecusaDoArquivo('arquivo_malformado');
    this.lancamentos += 1;
    if (this.lancamentos > MAXIMO_DE_LANCAMENTOS) throw new RecusaDoArquivo('linhas_demais');
  }

  private fechar(nome: NomeDoBloco): void {
    if (this.abertos.pop()?.nome !== nome) throw new RecusaDoArquivo('arquivo_malformado');
  }

  private encerrar(): readonly BlocoDoOfx[] {
    if (!this.blocos.some(({ nome }) => nome === 'OFX')) throw new RecusaDoArquivo('formato_nao_reconhecido');
    if (this.abertos.length > 0) throw new RecusaDoArquivo('arquivo_incompleto');
    return this.blocos;
  }
}
