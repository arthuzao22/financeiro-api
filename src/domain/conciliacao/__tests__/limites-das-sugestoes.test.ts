import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { type AlvoDaConciliacao, chaveDoAlvo, naJanelaDe, semRepetir } from '../alvo-da-conciliacao.js';
import { ContagemPorAlvo } from '../contagem-por-alvo.js';
import { criteriosDeConciliacao } from '../criterios-de-conciliacao.js';
import { linhasQueCabem, passaDoLimite, type TamanhoDaDisputa } from '../limites-das-sugestoes.js';
import { motivosDa } from '../motivos-da-sugestao.js';
import { MovimentacaoCandidata } from '../movimentacao-candidata.js';

const alvo = (dia: number, centavos = -100n): AlvoDaConciliacao => ({
  data: DataDeNegocio.deCampos(2026, 12, dia),
  valor: Dinheiro.deCentavos(centavos),
});
const chaves = (alvos: readonly AlvoDaConciliacao[]): string[] => alvos.map(chaveDoAlvo);

describe('alvo da conciliação', () => {
  it('três dias para cada lado, sem repetir o que duas janelas têm em comum', () => {
    expect(chaves(naJanelaDe([alvo(2)]))).toEqual(
      ['11-29', '11-30', '12-01', '12-02', '12-03', '12-04', '12-05'].map((dia) => `2026-${dia}|-100`),
    );
    expect(naJanelaDe([alvo(10), alvo(11)])).toHaveLength(8);
    expect(naJanelaDe([alvo(10), alvo(10, 100n)])).toHaveLength(14);
  });

  it('o mesmo dia e valor é um alvo só; o outro lado é outro', () => {
    expect(chaves(semRepetir([alvo(10), alvo(10, 100n), alvo(10)]))).toEqual([
      '2026-12-10|-100',
      '2026-12-10|100',
    ]);
  });

  it('contagem: o que não veio tem zero', () => {
    const contagem = new ContagemPorAlvo([{ ...alvo(10), quantas: 3 }]);
    expect(contagem.somar([alvo(10), alvo(11)])).toBe(3);
    expect(chaves(contagem.comAlguma([alvo(9), alvo(10)]))).toEqual(['2026-12-10|-100']);
  });
});

describe('limites', () => {
  it('1.000 candidatas e 1.000 linhas ainda cabem', () => {
    expect(passaDoLimite({ candidatas: 1_000, linhas: 1_000 })).toBe(false);
    expect(passaDoLimite({ candidatas: 1_001, linhas: 1 })).toBe(true);
    expect(passaDoLimite({ candidatas: 1, linhas: 1_001 })).toBe(true);
    expect(passaDoLimite({ candidatas: 0, linhas: 1_001 })).toBe(false);
  });

  const cabem = (dias: readonly number[], disputa: TamanhoDaDisputa): number =>
    linhasQueCabem(
      dias.map((dia) => alvo(dia)),
      () => disputa,
    ).length;

  it('a página para antes da linha que passaria de um milhão de pares; a primeira sempre entra', () => {
    expect(cabem([1, 2, 3], { candidatas: 1_000, linhas: 1_000 })).toBe(1);
    expect(cabem([1, 2, 3], { candidatas: 1_000, linhas: 500 })).toBe(2);
    expect(cabem([1, 2, 3], { candidatas: 1_000, linhas: 333 })).toBe(3);
    expect(cabem([], { candidatas: 1, linhas: 1 })).toBe(0);
  });

  it('a página para antes da linha que passaria de 20.000 registros; sem candidata, nada se lê', () => {
    const dias = Array.from({ length: 28 }, (_, i) => i + 1);
    expect(cabem(dias, { candidatas: 1_000, linhas: 1 })).toBe(19);
    expect(cabem(dias, { candidatas: 1_000, linhas: 0 })).toBe(20);
    expect(cabem(dias, { candidatas: 0, linhas: 100_000 })).toBe(28);
  });

  it('para na primeira que não foi medida', () => {
    const medida = (um: AlvoDaConciliacao): TamanhoDaDisputa | undefined =>
      um.data.igual(alvo(3).data) ? undefined : { candidatas: 1, linhas: 1 };
    expect(
      linhasQueCabem(
        [1, 2, 3, 4].map((dia) => alvo(dia)),
        medida,
      ),
    ).toHaveLength(2);
  });

  it('linhas iguais contam uma vez, e a que passa do limite não conta', () => {
    expect(cabem([1, 1, 1, 2], { candidatas: 1_000, linhas: 1_000 })).toBe(3);
    expect(cabem([1, 2, 3], { candidatas: 5_000, linhas: 5_000 })).toBe(3);
  });
});

it('os motivos somam os pontos', () => {
  const candidata = new MovimentacaoCandidata({
    id: 'm',
    tipo: 'tarifa',
    sentido: 'saida',
    valor: Dinheiro.deCentavos(100n),
    dataEfetiva: alvo(11).data,
    pessoa: null,
    estornada: false,
  });
  expect(motivosDa({ candidata, pontos: 82 }, alvo(10), criteriosDeConciliacao())).toEqual({
    valor: 50,
    data: 22,
    texto: 10,
  });
});
