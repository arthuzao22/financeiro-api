import { describe, expect, it } from 'vitest';
import { Arvore, type NoDeArvore } from '../arvore.js';

function no(id: string, paiId: string | null, ativo = true): NoDeArvore {
  return { id, paiId, codigo: id, ativo };
}

/** Cadeia c1 → c2 → … → cN (c1 é a raiz). */
function cadeia(tamanho: number): NoDeArvore[] {
  return Array.from({ length: tamanho }, (_, i) => no(`c${String(i + 1)}`, i === 0 ? null : `c${String(i)}`));
}

// ADM → ADM.RH (ativo), ADM.TI (inativo) ; COM (raiz) ; ADM.RH → ADM.RH.1
const NOS = [
  no('ADM.RH.1', 'ADM.RH'),
  no('COM', null),
  no('ADM.TI', 'ADM', false),
  no('ADM', null),
  no('ADM.RH', 'ADM'),
];

describe('Arvore (genérica: plano de contas e centros de custo)', () => {
  const arvore = Arvore.de(NOS);

  it('pré-ordem: raízes e irmãos por código, cada um seguido dos descendentes, com o nível (raiz = 1)', () => {
    expect(arvore.emPreOrdem().map(({ no: n, nivel }) => `${n.id}:${String(nivel)}`)).toEqual([
      'ADM:1',
      'ADM.RH:2',
      'ADM.RH.1:3',
      'ADM.TI:2',
      'COM:1',
    ]);
  });

  it('ordena o código unidade a unidade (como COLLATE "C"): dígito, maiúscula, minúscula', () => {
    const outra = Arvore.de([no('b', null), no('B', null), no('a', null), no('1', null)]);
    expect(outra.emPreOrdem().map(({ no: n }) => n.codigo)).toEqual(['1', 'B', 'a', 'b']);
  });

  it('árvore vazia: pré-ordem vazia e nada encontrado', () => {
    const vazia = Arvore.de<NoDeArvore>([]);
    expect(vazia.emPreOrdem()).toEqual([]);
    expect(vazia.no('x')).toBeUndefined();
    expect(vazia.nivelDe('x')).toBeNull();
    expect(vazia.temCiclo('x')).toBe(false);
  });

  it('no, filhas por código, temFilhas e temFilhaAtiva (filho inativo não conta)', () => {
    expect(arvore.no('ADM.TI')?.ativo).toBe(false);
    expect(arvore.filhasDe('ADM').map((n) => n.id)).toEqual(['ADM.RH', 'ADM.TI']);
    expect(arvore.filhasDe('COM')).toEqual([]);
    expect(arvore.temFilhas('ADM.RH')).toBe(true);
    expect(arvore.temFilhas('ADM.RH.1')).toBe(false);
    expect(arvore.temFilhaAtiva('ADM')).toBe(true);
    const soInativa = Arvore.de([no('P', null), no('P.1', 'P', false)]);
    expect(soInativa.temFilhas('P')).toBe(true);
    expect(soInativa.temFilhaAtiva('P')).toBe(false);
  });

  it('codigoEmUso: outro nó (ativo ou inativo) com o código; o próprio não conta', () => {
    expect(arvore.codigoEmUso('ADM.TI', 'novo')).toBe(true);
    expect(arvore.codigoEmUso('ADM.TI', 'ADM.TI')).toBe(false);
    expect(arvore.codigoEmUso('adm', 'novo')).toBe(false);
    expect(arvore.encontrar((n) => !n.ativo)?.id).toBe('ADM.TI');
  });

  it('comProposta troca o nó do mesmo id e acrescenta o de id novo, sem mexer na original', () => {
    const movida = arvore.comProposta(no('ADM.RH', 'COM'));
    expect(movida.filhasDe('COM').map((n) => n.id)).toEqual(['ADM.RH']);
    expect(movida.nivelDe('ADM.RH.1')).toBe(3);
    expect(arvore.filhasDe('COM')).toEqual([]);
    expect(
      arvore
        .comProposta(no('ADM.AA', 'ADM'))
        .filhasDe('ADM')
        .map((n) => n.id),
    ).toEqual(['ADM.AA', 'ADM.RH', 'ADM.TI']);
    expect(arvore.no('ADM.AA')).toBeUndefined();
  });

  it('ciclo: pai = si e pai = descendente; o nível vira null e a subida termina', () => {
    const ciclica = arvore.comProposta(no('ADM', 'ADM.RH.1'));
    expect(ciclica.temCiclo('ADM')).toBe(true);
    expect(ciclica.temCiclo('ADM.RH.1')).toBe(true);
    expect(ciclica.nivelDe('ADM')).toBeNull();
    expect(ciclica.temCiclo('COM')).toBe(false);
    expect(ciclica.profundidadeMaximaDaSubarvore('ADM')).toBe(2);
    expect(arvore.comProposta(no('COM', 'COM')).temCiclo('COM')).toBe(true);
    expect(arvore.temCiclo('ADM.RH.1')).toBe(false);
  });

  it('pai fora da árvore: sem ciclo e sem nível (não chega a uma raiz)', () => {
    const solta = arvore.comProposta(no('X', 'fantasma'));
    expect(solta.temCiclo('X')).toBe(false);
    expect(solta.nivelDe('X')).toBeNull();
  });

  it('profundidade da subárvore (folha = 0) e nível numa cadeia de 120 níveis', () => {
    expect(arvore.profundidadeMaximaDaSubarvore('ADM')).toBe(2);
    expect(arvore.profundidadeMaximaDaSubarvore('COM')).toBe(0);
    const funda = Arvore.de(cadeia(120));
    expect(funda.nivelDe('c120')).toBe(120);
    expect(funda.profundidadeMaximaDaSubarvore('c1')).toBe(119);
    expect(funda.temCiclo('c120')).toBe(false);
    expect(funda.emPreOrdem()).toHaveLength(120);
  });
});
