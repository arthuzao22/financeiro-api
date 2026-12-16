import { describe, expect, it } from 'vitest';
import { ArvoreDeCategorias, type NoDaCategoria } from '../arvore-de-categorias.js';

function no(id: string, paiId: string | null, extra: Partial<NoDaCategoria> = {}): NoDaCategoria {
  return {
    id,
    paiId,
    codigo: id,
    natureza: 'despesa',
    analitica: false,
    ativo: true,
    linhaDreId: null,
    funcao: null,
    ...extra,
  };
}

// 4 → 4.02 → 4.02.01 ; 4 → 4.01 ; 3 (raiz)
const NOS = [no('4.02.01', '4.02'), no('4', null), no('4.02', '4'), no('3', null), no('4.01', '4')];

describe('ArvoreDeCategorias', () => {
  const arvore = ArvoreDeCategorias.de(NOS);

  it('pré-ordem: raízes e irmãs por código, cada uma seguida das descendentes, com o nível', () => {
    expect(arvore.emPreOrdem().map(({ no: n, nivel }) => `${n.id}:${String(nivel)}`)).toEqual([
      '3:1',
      '4:1',
      '4.01:2',
      '4.02:2',
      '4.02.01:3',
    ]);
  });

  it('ordena o código unidade a unidade (como COLLATE "C"): maiúscula antes de minúscula', () => {
    const outra = ArvoreDeCategorias.de([no('b', null), no('B', null), no('a', null)]);
    expect(outra.emPreOrdem().map(({ no: n }) => n.codigo)).toEqual(['B', 'a', 'b']);
  });

  it('nível, filhas, filha ativa e profundidade da subárvore', () => {
    expect(arvore.nivelDe('4.02.01')).toBe(3);
    expect(arvore.nivelDe('inexistente')).toBeNull();
    expect(arvore.filhasDe('4').map((n) => n.id)).toEqual(['4.01', '4.02']);
    expect(arvore.temFilhas('4.02.01')).toBe(false);
    expect(arvore.temFilhaAtiva('4.02')).toBe(true);
    expect(arvore.profundidadeMaximaDaSubarvore('4')).toBe(2);
    expect(arvore.profundidadeMaximaDaSubarvore('3')).toBe(0);
  });

  it('comProposta troca a categoria do mesmo id e acrescenta a de id novo, sem mexer na original', () => {
    const movida = arvore.comProposta(no('4.02', '3'));
    expect(movida.nivelDe('4.02.01')).toBe(3);
    expect(movida.filhasDe('3').map((n) => n.id)).toEqual(['4.02']);
    expect(arvore.filhasDe('3')).toEqual([]);
    expect(
      arvore
        .comProposta(no('nova', '4'))
        .filhasDe('4')
        .map((n) => n.id),
    ).toEqual(['4.01', '4.02', 'nova']);
  });

  it('ciclo: o novo pai é a própria categoria ou uma descendente; nível vira null', () => {
    const ciclica = arvore.comProposta(no('4', '4.02.01'));
    expect(ciclica.temCiclo('4')).toBe(true);
    expect(ciclica.nivelDe('4')).toBeNull();
    expect(ciclica.profundidadeMaximaDaSubarvore('4')).toBe(2);
    expect(arvore.comProposta(no('4', '4')).temCiclo('4')).toBe(true);
    expect(arvore.temCiclo('4.02.01')).toBe(false);
  });

  it('código em uso por outra categoria e categoria pela função', () => {
    const comFuncao = arvore.comProposta(no('4.01', '4', { analitica: true, funcao: 'juros_pagos' }));
    expect(arvore.codigoEmUso('4.01', 'outra')).toBe(true);
    expect(arvore.codigoEmUso('4.01', '4.01')).toBe(false);
    expect(comFuncao.comFuncao('juros_pagos')?.id).toBe('4.01');
    expect(arvore.comFuncao('juros_pagos')).toBeUndefined();
  });
});
