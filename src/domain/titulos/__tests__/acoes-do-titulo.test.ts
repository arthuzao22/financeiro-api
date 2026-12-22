import { describe, expect, it } from 'vitest';
import type { AtorDaTransicao } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import { aceitaDocumentos, acoesDoTitulo } from '../acoes-do-titulo.js';
import { STATUS_DO_TITULO, type StatusDoTitulo } from '../titulo.maquina.js';

function atorCom(...permissoes: Permissao[]): AtorDaTransicao {
  return { usuarioId: 'u', pode: (permissao) => permissoes.includes(permissao) };
}

const TUDO = atorCom('titulos.editar', 'titulos.cancelar', 'fiscal.registrar');
const SEM_FISCAL = atorCom('titulos.editar', 'titulos.cancelar');

describe('acoesDoTitulo', () => {
  it('recém-criado aberto, com editar, cancelar e fiscal → editar, cancelar, anexar e NF', () => {
    expect(acoesDoTitulo({ status: 'aberto', temBaixas: false }, TUDO)).toEqual([
      'editar',
      'cancelar',
      'anexar',
      'registrar_nota_fiscal',
    ]);
  });

  it('sem fiscal.registrar (módulo fiscal fora do plano) → sem registrar_nota_fiscal', () => {
    expect(acoesDoTitulo({ status: 'aberto', temBaixas: false }, SEM_FISCAL)).toEqual([
      'editar',
      'cancelar',
      'anexar',
    ]);
  });

  it('rejeitado → editar, reenviar, cancelar, anexar e NF', () => {
    expect(acoesDoTitulo({ status: 'rejeitado', temBaixas: false }, TUDO)).toEqual([
      'editar',
      'reenviar',
      'cancelar',
      'anexar',
      'registrar_nota_fiscal',
    ]);
  });

  it('RN-05: com baixas, nem editar nem cancelar; anexos e NF seguem', () => {
    expect(acoesDoTitulo({ status: 'aberto', temBaixas: true }, TUDO)).toEqual([
      'anexar',
      'registrar_nota_fiscal',
    ]);
  });

  it('sem permissão nenhuma → vazia', () => {
    expect(acoesDoTitulo({ status: 'aberto', temBaixas: false }, atorCom())).toEqual([]);
  });

  it('só titulos.editar: editar e anexar; reenviar no rejeitado; sem cancelar nem NF', () => {
    const operador = atorCom('titulos.editar');
    expect(acoesDoTitulo({ status: 'aberto', temBaixas: false }, operador)).toEqual(['editar', 'anexar']);
    expect(acoesDoTitulo({ status: 'rejeitado', temBaixas: false }, operador)).toEqual([
      'editar',
      'reenviar',
      'anexar',
    ]);
  });

  it('só fiscal.registrar: só registrar_nota_fiscal', () => {
    expect(acoesDoTitulo({ status: 'liquidado', temBaixas: true }, atorCom('fiscal.registrar'))).toEqual([
      'registrar_nota_fiscal',
    ]);
  });

  it.each<[StatusDoTitulo, string[]]>([
    ['aguardando_aprovacao', ['editar', 'cancelar', 'anexar', 'registrar_nota_fiscal']],
    ['aberto', ['editar', 'cancelar', 'anexar', 'registrar_nota_fiscal']],
    ['rejeitado', ['editar', 'reenviar', 'cancelar', 'anexar', 'registrar_nota_fiscal']],
    ['liquidado', ['anexar', 'registrar_nota_fiscal']],
    ['cancelado', []],
  ])('%s → %j', (status, esperado) => {
    expect(acoesDoTitulo({ status, temBaixas: false }, TUDO)).toEqual(esperado);
  });

  it.each(STATUS_DO_TITULO)('S5.5d: reaplicar_aprovacao com aprovacoes.configurar, em %s', (status) => {
    const administrador = atorCom('aprovacoes.configurar');
    const esperado = status === 'aguardando_aprovacao' ? ['reaplicar_aprovacao'] : [];
    expect(acoesDoTitulo({ status, temBaixas: false }, administrador)).toEqual(esperado);
  });

  it('cobre todos os estados da máquina', () => {
    expect(STATUS_DO_TITULO).toHaveLength(5);
  });
});

describe('D58 (g): aceitaDocumentos', () => {
  it.each<[StatusDoTitulo, boolean]>([
    ['aguardando_aprovacao', true],
    ['aberto', true],
    ['rejeitado', true],
    ['liquidado', true],
    ['cancelado', false],
  ])('RN-05: %s → %s', (status, esperado) => {
    expect(aceitaDocumentos(status)).toBe(esperado);
  });
});
