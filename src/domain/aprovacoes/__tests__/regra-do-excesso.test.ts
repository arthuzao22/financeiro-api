// S6.4e3 · quem decide o pedido de excesso de multa e juros (D75 e, D77 a, c, i). Cenários R1 a R7 e L2 do
// parecer do finance-analyst, em centavos.
import { describe, expect, it } from 'vitest';
import { CRITERIOS_DA_REGRA, CRITERIOS_SEM_VALOR } from '../criterios-da-regra.js';
import { OrdemPorExigencia } from '../ordem-por-exigencia.js';
import { RegraDoExcesso } from '../regra-do-excesso.js';
import { SelecaoDeRegra } from '../selecao-de-regra.js';
import { totalComPedidos } from '../total-com-pedidos.js';
import { centavos, MARKETING, nivelDe, regra, titulo } from './apoio.js';

const doExcesso = new RegraDoExcesso(
  new SelecaoDeRegra(CRITERIOS_DA_REGRA, new OrdemPorExigencia()),
  new SelecaoDeRegra(CRITERIOS_SEM_VALOR, new OrdemPorExigencia()),
);

const DOIS_NIVEIS = [nivelDe(1, ['ana']), nivelDe(2, ['davi'])];
const GESTOR = regra({ id: 'gestor', valorMinimo: centavos(500_000) });
const DIRETORIA = regra({ id: 'diretoria', valorMinimo: centavos(5_000_000), niveis: DOIS_NIVEIS });

type Outra = readonly [pagos: number, vigente: number, pendente: number];

const totalDe = (valor: number, teto: number, outras: readonly Outra[] = []): bigint =>
  totalComPedidos({
    valorDoTitulo: centavos(valor),
    teto: centavos(teto),
    outras: outras.map(([pagos, vigente, pendente]) => ({
      pagos: centavos(pagos),
      tetoVigente: centavos(vigente),
      tetoPendente: centavos(pendente),
    })),
  }).centavos;

describe('Total com pedidos e a regra dele: V = 120000, gestor em 500000, diretoria em 5000000', () => {
  it.each<[string, number, readonly Outra[], bigint, string]>([
    ['R1 um centavo antes', 4_879_999, [], 4_999_999n, 'gestor'],
    ['R1 na faixa', 4_880_000, [], 5_000_000n, 'diretoria'],
    ['R2 pendente na outra', 4_500_000, [[0, 0, 4_500_000]], 9_120_000n, 'diretoria'],
    ['R3 teto que já inclui o pago', 1_500_000, [[2_000_000, 3_000_000, 0]], 4_620_000n, 'gestor'],
    ['R4 teto e pendente', 1_500_000, [[0, 2_000_000, 3_000_000]], 4_620_000n, 'gestor'],
    ['R5 pagou acima do teto', 1_000_000, [[350_000, 300_000, 0]], 1_470_000n, 'gestor'],
    ['R6 rejeitado ou derrubado', 4_500_000, [[0, 0, 0]], 4_620_000n, 'gestor'],
    ['R7 na própria, só o teto novo', 4_500_000, [], 4_620_000n, 'gestor'],
    ['várias outras se somam', 1, [[1, 0, 0], [0, 2, 0], [0, 0, 3]], 120_007n, 'nenhuma'], // prettier-ignore
  ])('%s', (...caso) => {
    const [, teto, outras, total, quem] = caso;
    expect(totalDe(120_000, teto, outras)).toBe(total);
    const excesso = { titulo: titulo(120_000), total: centavos(Number(total)), aprovado: false };
    expect(doExcesso.escolher(excesso, [GESTOR, DIRETORIA])?.id ?? 'nenhuma').toBe(quem);
  });
});

describe('Nenhuma regra vale para o total, por causa do máximo', () => {
  const SUPERVISOR = regra({ id: 'supervisor', valorMaximo: centavos(100_000), niveis: DOIS_NIVEIS });
  const COM_MAXIMO = regra({
    id: 'gestor',
    valorMinimo: centavos(500_000),
    valorMaximo: centavos(1_000_000),
  });
  const DAS_DUAS = [SUPERVISOR, COM_MAXIMO];
  type Pedido = readonly [valor: number, teto: number, aprovado: boolean];
  const quem = ([valor, teto, aprovado]: Pedido, regras = DAS_DUAS): string =>
    doExcesso.escolher(
      { titulo: titulo(valor), total: centavos(Number(totalDe(valor, teto))), aprovado },
      regras,
    )?.id ?? 'nenhuma';

  it.each<[string, number, number, string]>([
    ['L2 dentro da faixa do gestor', 100_000, 600_000, 'gestor'],
    ['L2 no máximo do gestor', 100_000, 900_000, 'gestor'],
    ['L2 um centavo acima do máximo: ainda o gestor', 100_000, 900_001, 'gestor'],
    ['L2 muito acima: não volta ao supervisor', 100_000, 5_000_000, 'gestor'],
    ['um centavo antes do gestor: ninguém, vale o retrato', 100_000, 399_999, 'nenhuma'],
    ['D77 c: título de 500000 e só regra que ele já alcançava', 500_000, 600_000, 'nenhuma'],
  ])('aprovado: %s', (...caso) => {
    const [, valor, teto, esperado] = caso;
    expect(quem([valor, teto, true])).toBe(esperado);
  });

  it('D77 c: aprovado, só o supervisor até 100000 → ninguém, vale o retrato', () => {
    expect(quem([500_000, 6_000, true], [SUPERVISOR])).toBe('nenhuma');
  });

  it('D75 e: não aprovado, a única regra até 1000000 decide o total de 5120000', () => {
    expect(quem([120_000, 5_000_000, false], [COM_MAXIMO])).toBe('gestor');
  });

  it('entre as alcançadas, a mais restritiva, não a de maior valor', () => {
    const maior = regra({ ...COM_MAXIMO, id: 'maior', valorMinimo: centavos(800_000) });
    const exigente = regra({ ...COM_MAXIMO, id: 'exigente', niveis: DOIS_NIVEIS });
    expect(quem([100_000, 5_000_000, true], [maior, exigente])).toBe('exigente');
    expect(quem([100_000, 5_000_000, false], [maior, exigente])).toBe('exigente');
  });

  it('a de outra categoria e a inativa não decidem', () => {
    const deMarketing = regra({ ...COM_MAXIMO, categoriaIds: [MARKETING] });
    const inativa = regra({ ...COM_MAXIMO, ativo: false });
    expect(quem([100_000, 5_000_000, true], [deMarketing, inativa])).toBe('nenhuma');
  });
});
