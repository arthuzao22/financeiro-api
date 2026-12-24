import { describe, expect, it } from 'vitest';
import type { AtorDaTransicao } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import { acoesDaParcela, parcelaAceitaAgendamento, parcelaAceitaBaixa } from '../acoes-da-parcela.js';
import { STATUS_DA_PARCELA } from '../parcela.maquina.js';
import { STATUS_DO_TITULO, TIPOS_DO_TITULO } from '../titulo.maquina.js';

function atorCom(...permissoes: Permissao[]): AtorDaTransicao {
  return { usuarioId: 'u', pode: (permissao) => permissoes.includes(permissao) };
}

const AGENDAVEIS = new Set([
  'aberta/aguardando_aprovacao',
  'aberta/aberto',
  'aberta/rejeitado',
  'parcial/aguardando_aprovacao',
  'parcial/aberto',
  'parcial/rejeitado',
]);

const COMBINACOES = STATUS_DA_PARCELA.flatMap((statusDaParcela) =>
  STATUS_DO_TITULO.map((statusDoTitulo) => ({ statusDaParcela, statusDoTitulo })),
);

describe('D55 (b): parcelaAceitaAgendamento', () => {
  it.each(COMBINACOES)('parcela $statusDaParcela, título $statusDoTitulo', (situacao) => {
    const chave = `${situacao.statusDaParcela}/${situacao.statusDoTitulo}`;
    expect(parcelaAceitaAgendamento(situacao)).toBe(AGENDAVEIS.has(chave));
  });
});

describe('S6.4b: parcelaAceitaBaixa', () => {
  const aceitas = new Set(['pagar/aberta/aberto', 'pagar/parcial/aberto']);
  const comTipo = TIPOS_DO_TITULO.flatMap((tipoDoTitulo) =>
    COMBINACOES.map((situacao) => ({ ...situacao, tipoDoTitulo })),
  );

  it.each(comTipo)('$tipoDoTitulo: parcela $statusDaParcela, título $statusDoTitulo', (situacao) => {
    const chave = `${situacao.tipoDoTitulo}/${situacao.statusDaParcela}/${situacao.statusDoTitulo}`;
    expect(parcelaAceitaBaixa(situacao)).toBe(aceitas.has(chave));
  });
});

describe('D55 (j) e S6.4b: acoesDaParcela', () => {
  const aberta = { statusDaParcela: 'aberta', statusDoTitulo: 'aberto', tipoDoTitulo: 'pagar' } as const;
  const todas = atorCom('titulos.editar', 'baixas.registrar');

  it('cada ação com a permissão dela', () => {
    expect(acoesDaParcela(aberta, todas)).toEqual(['agendar', 'baixar']);
    expect(acoesDaParcela(aberta, atorCom('titulos.editar', 'titulos.ver'))).toEqual(['agendar']);
    expect(acoesDaParcela(aberta, atorCom('baixas.registrar', 'titulos.ver'))).toEqual(['baixar']);
    expect(acoesDaParcela(aberta, atorCom('titulos.ver', 'titulos.aprovar'))).toEqual([]);
  });

  it('a receber ou aguardando aprovação → só agendar', () => {
    expect(acoesDaParcela({ ...aberta, tipoDoTitulo: 'receber' }, todas)).toEqual(['agendar']);
    expect(acoesDaParcela({ ...aberta, statusDoTitulo: 'aguardando_aprovacao' }, todas)).toEqual(['agendar']);
  });

  it('parcela liquidada ou cancelada, ou título cancelado → vazia', () => {
    expect(acoesDaParcela({ ...aberta, statusDaParcela: 'liquidada' }, todas)).toEqual([]);
    expect(acoesDaParcela({ ...aberta, statusDaParcela: 'cancelada' }, todas)).toEqual([]);
    expect(acoesDaParcela({ ...aberta, statusDoTitulo: 'cancelado' }, todas)).toEqual([]);
  });
});
