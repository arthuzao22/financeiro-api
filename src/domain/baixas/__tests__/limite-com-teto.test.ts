import { describe, expect, it } from 'vitest';
import { regra, titulo } from '../../aprovacoes/__tests__/apoio.js';
import { CRITERIO_DE_VALOR, CRITERIOS_SEM_VALOR } from '../../aprovacoes/criterios-da-regra.js';
import { FaixasDeAprovacao } from '../../aprovacoes/faixas-de-aprovacao.js';
import { capturarRegra, centavos, data, pct } from '../../titulos/__tests__/apoio.js';
import { RegraDeEncargos } from '../../titulos/regra-de-encargos.js';
import type { BaixaDaParcela } from '../baixa-da-parcela.js';
import { LimiteComTeto } from '../limite-com-teto.js';
import { exigirDentroDoLimite, type LimiteDeEncargos } from '../limite-de-encargos.js';
import { LimiteDoAprovado } from '../limite-do-aprovado.js';
import { LimiteSemAprovacao } from '../limite-sem-aprovacao.js';
import { ToleranciaDeBaixa } from '../tolerancia-de-baixa.js';

/** Cenários A e N do parecer da S6.4e, em centavos. Vence em 01/03/2027. */
const EM_DIA = '2027-03-01';
const DIA_11 = '2027-03-11';
const DIA_21 = '2027-03-21';
const DIA_31 = '2027-03-31';
const TETO = 6000;

const baixa = (principal: number, encargos: number, em = DIA_11): BaixaDaParcela => ({
  principal: centavos(principal),
  multa: centavos(encargos),
  juros: centavos(0),
  data: data(em),
});

function toleranciaDe(valor: number, multa: string, juros: string): ToleranciaDeBaixa {
  const semDesconto = { desconto: centavos(0), descontoAte: null };
  const encargos = RegraDeEncargos.de({ multa: pct(multa), jurosAoMes: pct(juros), ...semDesconto });
  return ToleranciaDeBaixa.da({ valor: centavos(valor), vencimento: data(EM_DIA), encargos });
}

/** T1: R$ 1.000,00 aprovado, com multa de 2% e juros de 1% ao mês. */
const t1 = (teto: number): LimiteDeEncargos =>
  new LimiteComTeto(new LimiteDoAprovado(toleranciaDe(100000, '2', '1')), centavos(teto));

/** [limite, excesso], ou `null` = passa. */
function conferir(
  limite: LimiteDeEncargos,
  atual: BaixaDaParcela,
  anteriores: readonly BaixaDaParcela[] = [],
): readonly bigint[] | null {
  const acima = limite.conferir(anteriores, atual);
  return acima === null ? null : [acima.limite.centavos, acima.excesso.centavos];
}

describe('LimiteComTeto no título aprovado (D72 a)', () => {
  it.each<[string, number, BaixaDaParcela, readonly BaixaDaParcela[], readonly bigint[] | null]>([
    ['A1: abaixo do teto', TETO, baixa(100000, 5999), [], null],
    ['A1: no teto', TETO, baixa(100000, 6000), [], null],
    ['A2: um centavo acima', TETO, baixa(100000, 6001), [], [6000n, 1n]],
    ['A2: bem acima', TETO, baixa(100000, 7000), [], [6000n, 1000n]],
    ['A3: sem teto, no limite', 0, baixa(100000, 4333), [], null],
    ['A3: sem teto, acima', 0, baixa(100000, 6000), [], [4333n, 1667n]],
    ['A4: o que já foi pago entra no teto', TETO, baixa(60000, 4300), [baixa(40000, 1700)], null],
    ['A4: acima', TETO, baixa(60000, 4301), [baixa(40000, 1700)], [6000n, 1n]],
    ['A5: o resto do teto', TETO, baixa(60000, 2000, DIA_21), [baixa(40000, 4000)], null],
    ['A5: acima', TETO, baixa(60000, 2001, DIA_21), [baixa(40000, 4000)], [6000n, 1n]],
    ['A6: teto gasto, só o previsto (D70 e)', TETO, baixa(60000, 1600, DIA_21), [baixa(40000, 6000)], null],
    ['A6: acima do previsto', TETO, baixa(60000, 1601, DIA_21), [baixa(40000, 6000)], [6000n, 1601n]],
    ['A7: teto menor que o limite da D69', 4400, baixa(100000, 5000, DIA_31), [], null],
    ['A7: vale o maior, não a soma', 4400, baixa(100000, 5001, DIA_31), [], [5000n, 1n]],
  ])('%s', (...caso) => {
    const [, teto, atual, anteriores, esperado] = caso;
    expect(conferir(t1(teto), atual, anteriores)).toEqual(esperado);
  });

  it('a recusa não traz o total com encargos', () => {
    const erro = capturarRegra(() => {
      exigirDentroDoLimite(t1(TETO).conferir([], baixa(100000, 6001)));
    });
    expect(erro.codigo).toBe('baixa_acima_do_aprovado');
    expect(erro.detalhes).toEqual({ limite: '60.00', informado: '60.01', excesso: '0.01' });
  });
});

const R1 = regra({ valorMinimo: centavos(500000) });
const R2 = regra({ valorMinimo: centavos(1000000) });

interface SemAprovacao {
  readonly valor: number;
  readonly teto: number;
  readonly multa?: string;
}

function semAprovacao({ valor, teto, multa = '0' }: SemAprovacao): LimiteDeEncargos {
  const faixas = new FaixasDeAprovacao(CRITERIOS_SEM_VALOR, CRITERIO_DE_VALOR);
  const semTeto = new LimiteSemAprovacao({
    valorDoTitulo: centavos(valor),
    encargosDasOutras: { contam: centavos(0), cobertos: centavos(0) },
    faixas: faixas.doTitulo(titulo(valor, { tipo: 'pagar' }), [R1, R2]),
    tolerancia: toleranciaDe(valor, multa, '0'),
  });
  return new LimiteComTeto(semTeto, centavos(teto));
}

describe('LimiteComTeto no título que não passou por aprovação (D75 f)', () => {
  it.each<[string, SemAprovacao, readonly BaixaDaParcela[], number, bigint]>([
    ['N1: teto alto', { valor: 120000, teto: 5000000 }, [], 5000000, 5120001n],
    [
      'N2: parte paga dentro do limite',
      { valor: 120000, teto: 5000000 },
      [baixa(5000, 200000)],
      4800000,
      5120001n,
    ],
    ['N3: teto menor que o previsto', { valor: 499000, teto: 5000, multa: '2' }, [], 5000, 504001n],
    ['N4: teto menor que o limite da D69', { valor: 999000, teto: 3000 }, [], 3000, 1002001n],
  ])('%s: no teto passa; um centavo acima, limite = teto', (...caso) => {
    const [, cena, anteriores, noTeto, total] = caso;
    const limite = semAprovacao(cena);
    expect(limite.conferir(anteriores, baixa(5000, noTeto))).toBeNull();
    expect(limite.conferir(anteriores, baixa(5000, noTeto + 1))).toMatchObject({
      codigo: 'encargos_exigem_aprovacao',
      limite: centavos(cena.teto),
      excesso: centavos(1),
      totalComEncargos: { centavos: total },
    });
  });
});
