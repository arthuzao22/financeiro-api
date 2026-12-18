import { describe, expect, it } from 'vitest';
import type { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { fimDaSemana, LIMITES_DAS_JANELAS, type LimitesDaJanela } from '../janela-da-agenda.js';
import { data } from './apoio.js';

const texto = (valor: DataDeNegocio | undefined): string | undefined => valor?.paraTexto();

function emTexto(limites: LimitesDaJanela): Record<string, string | undefined> {
  return {
    vencimentoMinimo: texto(limites.vencimentoMinimo),
    vencimentoAntesDe: texto(limites.vencimentoAntesDe),
    previstaAte: texto(limites.previstaAte),
  };
}

/** Parcela aberta ou parcial (sem data programada) cai na janela? */
function cai(limites: LimitesDaJanela, vencimento: DataDeNegocio): boolean {
  const { vencimentoMinimo, vencimentoAntesDe, previstaAte } = limites;
  if (vencimentoMinimo !== undefined && vencimento.menorQue(vencimentoMinimo)) return false;
  if (vencimentoAntesDe !== undefined && !vencimento.menorQue(vencimentoAntesDe)) return false;
  return previstaAte === undefined || !vencimento.maiorQue(previstaAte);
}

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

describe('LIMITES_DAS_JANELAS (D53 i)', () => {
  const quarta = data('2027-03-17');

  it('vencidas: vencimento antes de hoje, sem outro limite', () => {
    expect(emTexto(LIMITES_DAS_JANELAS.vencidas(quarta))).toEqual({
      vencimentoMinimo: undefined,
      vencimentoAntesDe: '2027-03-17',
      previstaAte: undefined,
    });
  });

  it('hoje: vencimento a partir de hoje e prevista até hoje', () => {
    expect(emTexto(LIMITES_DAS_JANELAS.hoje(quarta))).toEqual({
      vencimentoMinimo: '2027-03-17',
      vencimentoAntesDe: undefined,
      previstaAte: '2027-03-17',
    });
  });

  it('semana: vencimento a partir de hoje e prevista até o domingo', () => {
    expect(emTexto(LIMITES_DAS_JANELAS.semana(quarta))).toEqual({
      vencimentoMinimo: '2027-03-17',
      vencimentoAntesDe: undefined,
      previstaAte: '2027-03-21',
    });
  });

  it('no domingo, a semana é só o dia (igual a hoje)', () => {
    const domingo = data('2027-03-21');
    expect(emTexto(LIMITES_DAS_JANELAS.semana(domingo))).toEqual(emTexto(LIMITES_DAS_JANELAS.hoje(domingo)));
  });

  it.each(['2027-03-15', '2027-03-17', '2027-03-21'])(
    'em %s: hoje ⊂ semana e vencidas disjunta das duas',
    (dia) => {
      const hoje = data(dia);
      const janelas = {
        vencidas: LIMITES_DAS_JANELAS.vencidas(hoje),
        hoje: LIMITES_DAS_JANELAS.hoje(hoje),
        semana: LIMITES_DAS_JANELAS.semana(hoje),
      };
      for (let deslocamento = -10; deslocamento <= 10; deslocamento += 1) {
        const vencimento = hoje.somarDias(deslocamento);
        if (cai(janelas.hoje, vencimento)) expect(cai(janelas.semana, vencimento)).toBe(true);
        if (cai(janelas.vencidas, vencimento)) expect(cai(janelas.semana, vencimento)).toBe(false);
        expect(cai(janelas.vencidas, vencimento)).toBe(deslocamento < 0);
      }
    },
  );
});
