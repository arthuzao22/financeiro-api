import { describe, expect, it } from 'vitest';
import type { DataDeNegocio } from '../../valores/data-de-negocio.js';
import {
  caiNaJanela,
  fimDaSemana,
  LIMITES_DAS_JANELAS,
  type DatasDaParcela,
  type LimitesDaJanela,
} from '../janela-da-agenda.js';
import { data } from './apoio.js';

const texto = (valor: DataDeNegocio | undefined): string | undefined => valor?.paraTexto();

function emTexto(limites: LimitesDaJanela): Record<string, string | undefined> {
  return {
    vencimentoAntesDe: texto(limites.vencimentoAntesDe),
    pendenteDesde: texto(limites.pendenteDesde),
    previstaAte: texto(limites.previstaAte),
  };
}

const semProgramada = (vencimento: DataDeNegocio): DatasDaParcela => ({ vencimento, dataProgramada: null });

describe('fimDaSemana (semana de segunda a domingo)', () => {
  it.each([
    ['2027-03-15', 'segunda', '2027-03-21'],
    ['2027-03-16', 'terça', '2027-03-21'],
    ['2027-03-17', 'quarta', '2027-03-21'],
    ['2027-03-18', 'quinta', '2027-03-21'],
    ['2027-03-19', 'sexta', '2027-03-21'],
    ['2027-03-20', 'sábado', '2027-03-21'],
    ['2027-03-21', 'domingo', '2027-03-21'],
  ])('%s (%s) → %s', (hoje, _dia, domingo) => {
    expect(fimDaSemana(data(hoje)).paraTexto()).toBe(domingo);
  });

  it.each([
    ['2027-03-08', '2027-03-14'],
    ['2027-03-09', '2027-03-14'],
    ['2027-03-10', '2027-03-14'],
    ['2027-03-11', '2027-03-14'],
    ['2027-03-12', '2027-03-14'],
    ['2027-03-13', '2027-03-14'],
    ['2027-03-14', '2027-03-14'],
    ['2027-03-07', '2027-03-07'],
    ['2027-02-26', '2027-02-28'],
    ['2027-04-30', '2027-05-02'],
    ['2027-12-31', '2028-01-02'],
  ])('D53 i, datas do parecer do finance-analyst: %s → %s', (hoje, domingo) => {
    expect(fimDaSemana(data(hoje)).paraTexto()).toBe(domingo);
  });

  it('vira o mês (quinta 29/04/2027 → domingo 02/05/2027)', () => {
    expect(fimDaSemana(data('2027-04-29')).paraTexto()).toBe('2027-05-02');
  });

  it('vira o ano (terça 28/12/2027 → domingo 02/01/2028)', () => {
    expect(fimDaSemana(data('2027-12-28')).paraTexto()).toBe('2028-01-02');
  });

  it('fevereiro bissexto (segunda 28/02/2028 → domingo 05/03; sábado 26/02 → domingo 27/02)', () => {
    expect(fimDaSemana(data('2028-02-28')).paraTexto()).toBe('2028-03-05');
    expect(fimDaSemana(data('2028-02-26')).paraTexto()).toBe('2028-02-27');
  });
});

describe('LIMITES_DAS_JANELAS (D53 i, D55 h)', () => {
  const quarta = data('2027-03-17');

  it('vencidas: vencimento antes de hoje, sem outro limite', () => {
    expect(emTexto(LIMITES_DAS_JANELAS.vencidas(quarta))).toEqual({
      vencimentoAntesDe: '2027-03-17',
      pendenteDesde: undefined,
      previstaAte: undefined,
    });
  });

  it('hoje: vencimento ou programada a partir de hoje e prevista até hoje', () => {
    expect(emTexto(LIMITES_DAS_JANELAS.hoje(quarta))).toEqual({
      vencimentoAntesDe: undefined,
      pendenteDesde: '2027-03-17',
      previstaAte: '2027-03-17',
    });
  });

  it('semana: vencimento ou programada a partir de hoje e prevista até o domingo', () => {
    expect(emTexto(LIMITES_DAS_JANELAS.semana(quarta))).toEqual({
      vencimentoAntesDe: undefined,
      pendenteDesde: '2027-03-17',
      previstaAte: '2027-03-21',
    });
  });

  it('no domingo, a semana é só o dia (igual a hoje)', () => {
    const domingo = data('2027-03-21');
    expect(emTexto(LIMITES_DAS_JANELAS.semana(domingo))).toEqual(emTexto(LIMITES_DAS_JANELAS.hoje(domingo)));
  });

  it.each(['2027-03-15', '2027-03-17', '2027-03-21'])(
    'em %s, sem data programada: hoje ⊂ semana e vencidas disjunta das duas',
    (dia) => {
      const hoje = data(dia);
      const janelas = {
        vencidas: LIMITES_DAS_JANELAS.vencidas(hoje),
        hoje: LIMITES_DAS_JANELAS.hoje(hoje),
        semana: LIMITES_DAS_JANELAS.semana(hoje),
      };
      for (let deslocamento = -10; deslocamento <= 10; deslocamento += 1) {
        const parcela = semProgramada(hoje.somarDias(deslocamento));
        if (caiNaJanela(janelas.hoje, parcela)) expect(caiNaJanela(janelas.semana, parcela)).toBe(true);
        if (caiNaJanela(janelas.vencidas, parcela)) expect(caiNaJanela(janelas.semana, parcela)).toBe(false);
        expect(caiNaJanela(janelas.vencidas, parcela)).toBe(deslocamento < 0);
      }
    },
  );

  it('com data programada: hoje ⊂ semana em qualquer combinação (−10..+10 dias)', () => {
    const hoje = data('2027-03-10');
    const janelaHoje = LIMITES_DAS_JANELAS.hoje(hoje);
    const janelaSemana = LIMITES_DAS_JANELAS.semana(hoje);
    const parcelas = Array.from({ length: 21 * 21 }, (_, indice) => ({
      vencimento: hoje.somarDias(Math.floor(indice / 21) - 10),
      dataProgramada: hoje.somarDias((indice % 21) - 10),
    }));
    const emHoje = parcelas.filter((parcela) => caiNaJanela(janelaHoje, parcela));
    expect(emHoje.length).toBeGreaterThan(0);
    expect(emHoje.every((parcela) => caiNaJanela(janelaSemana, parcela))).toBe(true);
  });
});

describe('D55 (h): janelas com data programada, cenários do finance-analyst (hoje qua 10/03/2027)', () => {
  const hoje = data('2027-03-10');
  const janelas = {
    vencidas: LIMITES_DAS_JANELAS.vencidas(hoje),
    hoje: LIMITES_DAS_JANELAS.hoje(hoje),
    semana: LIMITES_DAS_JANELAS.semana(hoje),
  };

  it.each([
    { id: 'J1', venc: '2027-03-12', prog: null, esperado: [false, false, true] },
    { id: 'J2', venc: '2027-03-20', prog: '2027-03-10', esperado: [false, true, true] },
    { id: 'J3', venc: '2027-03-05', prog: null, esperado: [true, false, false] },
    { id: 'J4', venc: '2027-03-05', prog: '2027-03-10', esperado: [true, true, true] },
    { id: 'J5', venc: '2027-03-05', prog: '2027-03-12', esperado: [true, false, true] },
    { id: 'J6', venc: '2027-03-05', prog: '2027-03-08', esperado: [true, false, false] },
    { id: 'J7', venc: '2027-03-20', prog: '2027-03-08', esperado: [false, true, true] },
    { id: 'J8', venc: '2027-03-05', prog: '2027-03-16', esperado: [true, false, false] },
    { id: 'J9', venc: '2027-03-12', prog: '2027-03-20', esperado: [false, false, false] },
  ])(
    '$id: vence $venc, programada $prog → [vencidas, hoje, semana] = $esperado',
    ({ venc, prog, esperado }) => {
      const parcela = { vencimento: data(venc), dataProgramada: prog === null ? null : data(prog) };
      expect([
        caiNaJanela(janelas.vencidas, parcela),
        caiNaJanela(janelas.hoje, parcela),
        caiNaJanela(janelas.semana, parcela),
      ]).toEqual(esperado);
    },
  );
});
