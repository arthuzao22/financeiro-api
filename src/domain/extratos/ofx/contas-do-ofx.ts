import {
  compararConta,
  identificadorDaConta,
  type ContaDoArquivo,
  type ContaEscolhida,
} from '../conta-do-arquivo.js';
import type { ContaDaLeitura } from '../leitor-de-extrato.js';
import { normalizarDescricao } from '../normalizador-de-descricao.js';
import { RecusaDoArquivo } from '../recusa-do-arquivo.js';
import type { BlocoDoOfx } from './bloco-do-ofx.js';

/** Uma conta do arquivo e os extratos dela (o banco pode repartir o período em mais de um). */
interface ContaComExtratos {
  readonly conta: ContaDoArquivo | null;
  readonly extratos: BlocoDoOfx[];
}

export interface EscolhaDaConta {
  readonly conta: ContaDaLeitura;
  readonly extratos: readonly BlocoDoOfx[];
}

/** Conta não tem tamanho para tanto; o excesso é cortado antes de qualquer comparação. */
const MAXIMO_DO_IDENTIFICADOR = 60;

/** Os campos do `BANKACCTFROM`. Duas contas, ou duas moedas, no mesmo extrato: não se sabe qual vale. */
function origemDoExtrato(extrato: BlocoDoOfx): (nome: string) => string | null {
  const [origem, ...outras] = extrato.filhosDoTipo('BANKACCTFROM');
  if (outras.length > 0 || origem?.repetiu('ACCTID') === true || extrato.repetiu('CURDEF')) {
    throw new RecusaDoArquivo('arquivo_malformado');
  }
  return (nome) => {
    const texto = origem?.campo(nome).texto ?? '';
    return texto === '' ? null : texto.slice(0, MAXIMO_DO_IDENTIFICADOR);
  };
}

const soLetrasEDigitos = (texto: string | null): string =>
  normalizarDescricao(texto ?? '').replaceAll(' ', '');

/** Corrente e poupança podem ter o mesmo número: o tipo separa, e as letras do número também. */
function agruparPorConta(extratos: readonly BlocoDoOfx[]): readonly ContaComExtratos[] {
  const grupos = new Map<string, ContaComExtratos>();
  for (const extrato of extratos) {
    const ler = origemDoExtrato(extrato);
    const [banco, agencia, numero, tipo] = [ler('BANKID'), ler('BRANCHID'), ler('ACCTID'), ler('ACCTTYPE')];
    const conta = numero === null ? null : { banco, agencia, numero };
    const chave = [banco, agencia, numero, tipo].map(soLetrasEDigitos).join('|');
    const grupo = grupos.get(chave) ?? { conta, extratos: [] };
    grupo.extratos.push(extrato);
    grupos.set(chave, grupo);
  }
  return [...grupos.values()];
}

/**
 * Com uma conta só, ela é lida e a situação diz se é a escolhida. Com várias, só a única que confere;
 * nenhuma ou mais de uma recusa o arquivo. Extrato sem conta ao lado de outro também: não há como saber de
 * quem são os lançamentos dele.
 */
export function escolherConta(extratos: readonly BlocoDoOfx[], escolhida: ContaEscolhida): EscolhaDaConta {
  const contas = agruparPorConta(extratos);
  const [primeira, ...demais] = contas;
  if (primeira === undefined) throw new RecusaDoArquivo('sem_lancamentos');
  const semNumero = contas.some(({ conta }) => identificadorDaConta(conta?.numero ?? null) === '');
  if (extratos.length > 1 && semNumero) throw new RecusaDoArquivo('extrato_sem_conta');
  const situacao = (item: ContaComExtratos): ContaDaLeitura['situacao'] =>
    compararConta(item.conta, escolhida);
  const candidatas = demais.length === 0 ? contas : contas.filter((item) => situacao(item) === 'confere');
  const [lida, ...ambiguas] = candidatas;
  if (lida === undefined || ambiguas.length > 0) throw new RecusaDoArquivo('varias_contas_no_arquivo');
  const outras = contas.filter((item) => item !== lida).flatMap(({ conta }) => conta ?? []);
  return {
    conta: { situacao: situacao(lida), doArquivo: lida.conta, outras },
    extratos: lida.extratos,
  };
}
