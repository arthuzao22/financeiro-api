import type { Dinheiro } from '../../valores/dinheiro.js';
import type { ColetorDaLeitura } from '../coletor-da-leitura.js';
import { dataDoOfx } from '../data-do-extrato.js';
import { documentoDoExtrato } from '../documento-do-extrato.js';
import type {
  AvisoDoLancamento,
  CampoDoExtrato,
  CodigoDeErroDeLinha,
  Lancamento,
} from '../leitor-de-extrato.js';
import { MAXIMO_DO_FITID, MAXIMO_POR_CAMPO } from '../limites-da-leitura.js';
import { normalizarDescricao } from '../normalizador-de-descricao.js';
import { valorDoOfx } from '../valor-do-extrato.js';
import type { BlocoDoOfx } from './bloco-do-ofx.js';
import { decodificarEntidades } from './entidades-do-ofx.js';
import { ehReal } from './moeda-do-ofx.js';

export type SentidoDoTipo = 'entrada' | 'saida';

/** O que o `TRNTYPE` diz do sentido. Os outros tipos (`OTHER`, `XFER`, `INT`...) não dizem nada. */
const SENTIDO_DO_TIPO: ReadonlyMap<string, SentidoDoTipo> = new Map([
  ['DEBIT', 'saida'],
  ['CHECK', 'saida'],
  ['PAYMENT', 'saida'],
  ['FEE', 'saida'],
  ['SRVCHG', 'saida'],
  ['DIRECTDEBIT', 'saida'],
  ['CASH', 'saida'],
  ['CREDIT', 'entrada'],
  ['DEP', 'entrada'],
  ['DIRECTDEP', 'entrada'],
]);

/** `CHECK` também é o depósito de um cheque recebido: positivo, não é motivo de aviso. */
const SEM_AVISO_DE_SINAL = 'CHECK';

/** Repetidos com conteúdo diferente, não há como saber qual vale. */
const SEM_REPETICAO_DIFERENTE: readonly string[] = ['FITID', 'NAME'];

export interface TransacaoDoOfx {
  readonly lancamento: Lancamento;
  /** Pelo tipo que o banco informou, e não pelo sinal do valor. */
  readonly sentido: SentidoDoTipo | null;
}

interface PedidoDeCampo {
  readonly nome: string;
  readonly campo: CampoDoExtrato;
  readonly maximo?: number;
}

const emUmaLinha = (texto: string): string =>
  texto
    .split('\n')
    .map((linha) => linha.trim())
    .filter((linha) => linha !== '')
    .join(' ');

/** `NAME` e `MEMO`; se um contém o outro, só o maior. */
function juntar(nome: string, memo: string): string {
  const nomeNormalizado = normalizarDescricao(nome);
  const memoNormalizado = normalizarDescricao(memo);
  if (memoNormalizado.includes(nomeNormalizado)) return memo || nome;
  return nomeNormalizado.includes(memoNormalizado) ? nome : `${nome} ${memo}`;
}

function avisosDoSinal(tipo: string, valor: Dinheiro): readonly AvisoDoLancamento[] {
  const contrario: SentidoDoTipo = valor.ehNegativo() ? 'entrada' : 'saida';
  const diverge = SENTIDO_DO_TIPO.get(tipo) === contrario && tipo !== SEM_AVISO_DE_SINAL;
  return diverge && !valor.ehZero() ? ['tipo_e_sinal_divergentes'] : [];
}

/** Lê um `STMTTRN`. Os erros vão para o coletor; a transação com erro sai nula. */
export class LeitorDeTransacao {
  constructor(
    private readonly bloco: BlocoDoOfx,
    private readonly posicao: number,
    private readonly coletor: ColetorDaLeitura,
  ) {}

  ler(): TransacaoDoOfx | null {
    this.conferirMoeda();
    const data = this.obrigatorio({ nome: 'DTPOSTED', campo: 'data' }, dataDoOfx);
    const valor = this.obrigatorio({ nome: 'TRNAMT', campo: 'valor' }, valorDoOfx);
    const nome = this.texto({ nome: 'NAME', campo: 'descricao' });
    const memo = this.texto({ nome: 'MEMO', campo: 'descricao' });
    const fitid = this.fitid();
    const documento = this.documento();
    if (data === null || valor === null) return null;
    const [tipo = ''] = this.bloco.campo('TRNTYPE').texto.toUpperCase().split(/\s/, 1);
    const avisos = avisosDoSinal(tipo, valor);
    const lugar = { linha: this.bloco.linha, posicao: this.posicao };
    return {
      lancamento: { ...lugar, data, valor, descricao: juntar(nome, memo), documento, fitid, avisos },
      sentido: SENTIDO_DO_TIPO.get(tipo) ?? null,
    };
  }

  /** `CURRENCY` diz que o valor está em outra moeda (em `ORIGCURRENCY` ele já foi convertido). */
  private conferirMoeda(): void {
    const outra = this.bloco.filhosDoTipo('CURRENCY').some((moeda) => !ehReal(moeda.campo('CURSYM').texto));
    if (outra) this.anotar({ nome: 'CURRENCY', campo: 'valor' }, 'moeda_nao_suportada');
  }

  private fitid(): string | null {
    const texto = this.texto({ nome: 'FITID', campo: 'fitid', maximo: MAXIMO_DO_FITID });
    return texto === '' ? null : texto;
  }

  private documento(): string | null {
    const [cheque, referencia] = ['CHECKNUM', 'REFNUM'].map((nome) =>
      documentoDoExtrato(this.texto({ nome, campo: 'documento' })),
    );
    return cheque ?? referencia ?? null;
  }

  private obrigatorio<T extends object>(
    pedido: PedidoDeCampo,
    ler: (texto: string) => T | CodigoDeErroDeLinha,
  ): T | null {
    const { texto, linha } = this.bloco.campo(pedido.nome);
    const lido = texto === '' ? 'campo_ausente' : ler(texto);
    const resultado = this.bloco.repetiu(pedido.nome) ? 'campo_repetido' : lido;
    return this.coletor.campo(resultado, { linha, posicao: this.posicao }, pedido.campo);
  }

  private texto(pedido: PedidoDeCampo): string {
    const { texto } = this.bloco.campo(pedido.nome);
    if (SEM_REPETICAO_DIFERENTE.includes(pedido.nome) && this.bloco.divergiu(pedido.nome)) {
      this.anotar(pedido, 'campo_repetido');
    }
    if (texto.length <= (pedido.maximo ?? MAXIMO_POR_CAMPO)) return emUmaLinha(decodificarEntidades(texto));
    this.anotar(pedido, 'campo_longo_demais');
    return '';
  }

  private anotar(pedido: PedidoDeCampo, codigo: CodigoDeErroDeLinha): void {
    const { linha } = this.bloco.campo(pedido.nome);
    this.coletor.anotarErro({ linha, posicao: this.posicao, codigo, campo: pedido.campo });
  }
}
