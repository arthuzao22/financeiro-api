import { ColetorDaLeitura } from '../coletor-da-leitura.js';
import type {
  ContextoDaLeitura,
  ExtratoLido,
  LeitorDeExtrato,
  ResultadoDaLeitura,
} from '../leitor-de-extrato.js';
import { ehLinhaDeSaldo } from '../linha-de-saldo.js';
import { comRecusa, RecusaDoArquivo } from '../recusa-do-arquivo.js';
import type { BlocoDoOfx } from './bloco-do-ofx.js';
import { escolherConta } from './contas-do-ofx.js';
import { MontadorDeBlocos } from './montador-de-blocos.js';
import { resumoDoOfx } from './saldo-do-ofx.js';
import { LeitorDeTransacao, type SentidoDoTipo, type TransacaoDoOfx } from './transacao-do-ofx.js';

/** `SEVERITY` manda; sem ele, vale o código, em que zero é sucesso. */
function ehStatusDeErro(bloco: BlocoDoOfx): boolean {
  if (bloco.nome !== 'STATUS') return false;
  const gravidade = bloco.campo('SEVERITY').texto.toUpperCase();
  return gravidade === '' ? !/^0*$/.test(bloco.campo('CODE').texto) : gravidade === 'ERROR';
}

/** A correção troca ou apaga um lançamento de outro extrato: importada como nova, entraria em dobro. */
function recusarCorrecoes(lancamentos: readonly BlocoDoOfx[]): void {
  const corrige = (bloco: BlocoDoOfx): boolean =>
    ['CORRECTFITID', 'CORRECTACTION'].some((nome) => bloco.campo(nome).texto !== '');
  if (lancamentos.some(corrige)) throw new RecusaDoArquivo('correcao_de_lancamento');
}

/**
 * Recusa, sem inverter por conta própria, quando o sinal não separa saída de entrada:
 * - saída positiva e nenhum valor negativo: o banco não gravou o sinal;
 * - saída positiva, entrada negativa e nenhum lançamento de acordo com o tipo: os sinais vieram trocados.
 *
 * A linha de saldo não conta: o sinal dela não diz nada dos outros.
 */
function conferirSinais(transacoes: readonly TransacaoDoOfx[]): void {
  const queMovem = transacoes.filter(
    ({ lancamento }) => !lancamento.valor.ehZero() && !ehLinhaDeSaldo(lancamento.descricao),
  );
  const existe = (sentido: SentidoDoTipo, negativo: boolean): boolean =>
    queMovem.some((item) => item.sentido === sentido && item.lancamento.valor.ehNegativo() === negativo);
  const semNegativo = !queMovem.some(({ lancamento }) => lancamento.valor.ehNegativo());
  const trocados = existe('entrada', true) && !existe('entrada', false) && !existe('saida', true);
  if (existe('saida', false) && (semNegativo || trocados)) throw new RecusaDoArquivo('sinal_nao_confiavel');
}

/** Extrato bancário em OFX 1.x (SGML) ou 2.x (XML). */
export class LeitorOfx implements LeitorDeExtrato {
  ler(texto: string, contexto: ContextoDaLeitura): ResultadoDaLeitura {
    return comRecusa(() => this.lerBlocos(MontadorDeBlocos.montar(texto), contexto));
  }

  private lerBlocos(blocos: readonly BlocoDoOfx[], contexto: ContextoDaLeitura): ExtratoLido {
    if (blocos.some(ehStatusDeErro)) throw new RecusaDoArquivo('extrato_com_erro_do_banco');
    const doArquivo = blocos.filter(({ nome }) => nome === 'STMTRS');
    const { conta, extratos } = escolherConta(doArquivo, contexto.conta);
    const coletor = new ColetorDaLeitura(contexto);
    const lancamentos = extratos.flatMap((extrato) => extrato.filhosDoTipo('STMTTRN'));
    recusarCorrecoes(lancamentos);
    const transacoes = lancamentos.flatMap(
      (bloco, indice) => new LeitorDeTransacao(bloco, indice + 1, coletor).ler() ?? [],
    );
    coletor.recusarSeHouverErros();
    conferirSinais(transacoes);
    for (const { lancamento } of transacoes) coletor.registrar(lancamento);
    return coletor.encerrar({ conta, ...resumoDoOfx(extratos) });
  }
}
