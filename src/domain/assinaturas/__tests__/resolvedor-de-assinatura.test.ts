import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import {
  ResolvedorDeAssinatura,
  type AssinaturaCandidata,
  type TitularDaAssinatura,
} from '../resolvedor-de-assinatura.js';
import { Vigencia } from '../vigencia.js';

interface Candidata extends AssinaturaCandidata {
  readonly id: string;
}

/** `periodo`: "de..ate" ou "de.." (em aberto). */
const candidata = (id: string, titular: TitularDaAssinatura, periodo: string): Candidata => {
  const [de = '', ate = ''] = periodo.split('..');
  return { id, titular, vigencia: Vigencia.deTextos(de, ate === '' ? null : ate) };
};

const HOJE = DataDeNegocio.deTexto('2027-06-15');
const resolvedor = new ResolvedorDeAssinatura();
const idDe = (escolhida: Candidata | null): string | null => escolhida?.id ?? null;

describe('ResolvedorDeAssinatura (RN-23)', () => {
  it('RN-23: sem candidatas, nenhuma cobre (D34: só os sempre ativos)', () => {
    expect(resolvedor.resolver([], HOJE)).toBeNull();
  });

  it('RN-23: só a própria vigente → a própria', () => {
    const propria = candidata('propria', 'empresa', '2027-01-01..');
    expect(idDe(resolvedor.resolver([propria], HOJE))).toBe('propria');
  });

  it('RN-23: grupo com assinatura vigente → a do grupo, mesmo com a própria vigente', () => {
    const propria = candidata('propria', 'empresa', '2027-01-01..');
    const doGrupo = candidata('grupo', 'grupo', '2027-06-01..');
    expect(idDe(resolvedor.resolver([propria, doGrupo], HOJE))).toBe('grupo');
    expect(idDe(resolvedor.resolver([doGrupo, propria], HOJE))).toBe('grupo');
  });

  it('RN-23: assinatura do grupo vencida ou futura não cobre → a própria', () => {
    const propria = candidata('propria', 'empresa', '2027-01-01..');
    const vencida = candidata('vencida', 'grupo', '2027-01-01..2027-06-14');
    const futura = candidata('futura', 'grupo', '2027-06-16..');
    expect(idDe(resolvedor.resolver([vencida, futura, propria], HOJE))).toBe('propria');
  });

  it('RN-23: nenhuma vigente na data → null', () => {
    const vencida = candidata('vencida', 'empresa', '2027-01-01..2027-06-14');
    const futura = candidata('futura', 'empresa', '2027-06-16..');
    expect(resolvedor.resolver([vencida, futura], HOJE)).toBeNull();
  });

  it('bordas: o primeiro e o último dia da vigência cobrem', () => {
    const comecaHoje = candidata('comeca', 'empresa', '2027-06-15..');
    const terminaHoje = candidata('termina', 'grupo', '2027-01-01..2027-06-15');
    expect(idDe(resolvedor.resolver([comecaHoje], HOJE))).toBe('comeca');
    expect(idDe(resolvedor.resolver([terminaHoje, comecaHoje], HOJE))).toBe('termina');
  });

  it('troca de plano no meio do ano: a anterior fechada ontem, a nova desde hoje → a nova', () => {
    const anterior = candidata('anterior', 'empresa', '2027-01-01..2027-06-14');
    const nova = candidata('nova', 'empresa', '2027-06-15..');
    expect(idDe(resolvedor.resolver([anterior, nova], HOJE))).toBe('nova');
  });

  it('duas vigentes do mesmo titular (o banco impede): vence a que começou por último', () => {
    const antiga = candidata('antiga', 'empresa', '2027-01-01..');
    const recente = candidata('recente', 'empresa', '2027-05-01..');
    expect(idDe(resolvedor.resolver([antiga, recente], HOJE))).toBe('recente');
    expect(idDe(resolvedor.resolver([recente, antiga], HOJE))).toBe('recente');
    const doGrupoA = candidata('grupo-a', 'grupo', '2027-02-01..');
    const doGrupoB = candidata('grupo-b', 'grupo', '2027-01-01..');
    expect(idDe(resolvedor.resolver([doGrupoA, doGrupoB], HOJE))).toBe('grupo-a');
  });

  it('devolve a própria candidata (com os campos extras de quem chamou)', () => {
    const propria = candidata('propria', 'empresa', '2027-01-01..');
    expect(resolvedor.resolver([propria], HOJE)).toBe(propria);
  });
});
