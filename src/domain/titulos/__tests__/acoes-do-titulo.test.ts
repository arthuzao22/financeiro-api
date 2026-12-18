import { describe, expect, it } from 'vitest';
import type { AtorDaTransicao } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import { acoesDoTitulo } from '../acoes-do-titulo.js';
import { STATUS_DO_TITULO, type StatusDoTitulo } from '../titulo.maquina.js';

function atorCom(...permissoes: Permissao[]): AtorDaTransicao {
  return { usuarioId: 'u', pode: (permissao) => permissoes.includes(permissao) };
}

const TUDO = atorCom('titulos.editar', 'titulos.cancelar');

describe('acoesDoTitulo', () => {
  it('recém-criado aberto, com editar e cancelar → editar e cancelar', () => {
    expect(acoesDoTitulo({ status: 'aberto', temBaixas: false }, TUDO)).toEqual(['editar', 'cancelar']);
  });

  it('rejeitado → editar, reenviar e cancelar', () => {
    expect(acoesDoTitulo({ status: 'rejeitado', temBaixas: false }, TUDO)).toEqual([
      'editar',
      'reenviar',
      'cancelar',
    ]);
  });

  it('RN-05: com baixas, nem editar nem cancelar', () => {
    expect(acoesDoTitulo({ status: 'aberto', temBaixas: true }, TUDO)).toEqual([]);
  });

  it('sem permissão nenhuma → vazia', () => {
    expect(acoesDoTitulo({ status: 'aberto', temBaixas: false }, atorCom())).toEqual([]);
  });

  it('só titulos.editar: editar; reenviar no rejeitado; sem cancelar', () => {
    const operador = atorCom('titulos.editar');
    expect(acoesDoTitulo({ status: 'aberto', temBaixas: false }, operador)).toEqual(['editar']);
    expect(acoesDoTitulo({ status: 'rejeitado', temBaixas: false }, operador)).toEqual([
      'editar',
      'reenviar',
    ]);
  });

  it.each<[StatusDoTitulo, string[]]>([
    ['aguardando_aprovacao', ['editar', 'cancelar']],
    ['aberto', ['editar', 'cancelar']],
    ['rejeitado', ['editar', 'reenviar', 'cancelar']],
    ['liquidado', []],
    ['cancelado', []],
  ])('%s → %j', (status, esperado) => {
    expect(acoesDoTitulo({ status, temBaixas: false }, TUDO)).toEqual(esperado);
  });

  it('cobre todos os estados da máquina', () => {
    expect(STATUS_DO_TITULO).toHaveLength(5);
  });
});
