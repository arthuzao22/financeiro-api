// S6.6b · a chave que volta: as parcelas comparadas como conjunto, sem ordem nem versão (D82 i).
import { describe, expect, it } from 'vitest';
import type { MovimentacaoGravada } from '../../movimentacoes/services/livro-da-baixa.service.js';
import { baixaRepetida } from '../services/baixa-repetida.js';
import type { PedidoDeBaixas } from '../services/pedido-de-baixas.js';
import { ATOR, centavos, dia, ORIGEM, type Pagamento, titulosDoPedido } from './apoio-do-nucleo.js';

const P1 = { titulo: 't1', parcela: 'p1', principal: 100_000n, multa: 2_000n, juros: 400n };
const P2 = { titulo: 't1', parcela: 'p2', principal: 50_000n };
const P3 = { titulo: 't2', parcela: 'p3', principal: 30_000n, desconto: 1_500n };
const TODAS: readonly Pagamento[] = [P1, P2, P3];

const alocacaoDe = ({ parcela, principal, multa = 0n, juros = 0n, desconto = 0n }: Pagamento): Alocacao => ({
  parcelaId: parcela,
  principal: centavos(principal),
  multa: centavos(multa),
  juros: centavos(juros),
  desconto: centavos(desconto),
});
type Alocacao = MovimentacaoGravada['alocacoes'][number];

const GRAVADA: MovimentacaoGravada = {
  id: 'mov',
  tipo: 'pagamento',
  sentido: 'saida',
  contaId: 'conta',
  dataEfetiva: dia('2027-03-10'),
  valor: centavos(180_900n),
  descricao: 'Padrão',
  pessoaId: 'fornecedor',
  estornoDeId: null,
  estornoId: null,
  parId: null,
  alocacoes: TODAS.map(alocacaoDe),
};

function repetir(pagamentos: readonly Pagamento[], mudancas: Partial<PedidoDeBaixas> = {}): string[] | null {
  const pedido = {
    ator: ATOR,
    origem: ORIGEM,
    chave: 'chave',
    contaId: 'conta',
    dataEfetiva: dia('2027-03-10'),
    titulos: titulosDoPedido(pagamentos),
    ...mudancas,
  };
  const repetida = baixaRepetida(GRAVADA, { pedido, descricaoPadrao: 'Padrão' });
  return repetida?.alocacoes.map(({ parcelaId }) => parcelaId) ?? null;
}

describe('baixaRepetida', () => {
  it('22 a: outra ordem e outra versão são a mesma baixa, devolvida na ordem do pedido', () => {
    expect(repetir(TODAS)).toEqual(['p1', 'p2', 'p3']);
    expect(repetir([P3, { ...P2, versao: 9 }, P1])).toEqual(['p3', 'p2', 'p1']);
    expect(repetir(TODAS, { descricao: 'Padrão' })).toHaveLength(3);
  });

  it.each<[string, readonly Pagamento[], Partial<PedidoDeBaixas>?]>([
    ['22 b: um centavo a menos', [P1, { ...P2, principal: 49_999n }, P3]],
    ['um centavo de uma para a outra', [P1, { ...P2, principal: 49_999n }, { ...P3, principal: 30_001n }]],
    ['multa no lugar de juros', [{ ...P1, multa: 400n, juros: 2_000n }, P2, P3]],
    ['encargo trocado de parcela', [{ ...P1, multa: 0n }, { ...P2, multa: 2_000n }, P3]],
    ['o desconto', [P1, P2, { ...P3, principal: 29_999n, desconto: 1_499n }]],
    ['uma parcela a menos', [P1, P2]],
    ['outra parcela', [P1, P2, { ...P3, parcela: 'p4' }]],
    ['uma repetida no lugar de outra', [P1, P1, P3]],
    ['uma parcela a mais', [...TODAS, { ...P3, parcela: 'p4' }]],
    ['a conta', TODAS, { contaId: 'outra' }],
    ['a data', TODAS, { dataEfetiva: dia('2027-03-09') }],
    ['a descrição', TODAS, { descricao: 'Outra' }],
  ])('%s → outro conteúdo', (_caso, pagamentos, mudancas) => {
    expect(repetir(pagamentos, mudancas)).toBeNull();
  });
});
