import { describe, expect, it } from 'vitest';
import type { AtorDaTransicao } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import { acoesDaParcela, parcelaAceitaAgendamento } from '../acoes-da-parcela.js';
import { STATUS_DA_PARCELA } from '../parcela.maquina.js';
import { STATUS_DO_TITULO } from '../titulo.maquina.js';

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

describe('D55 (j): acoesDaParcela', () => {
  const aberta = { statusDaParcela: 'aberta', statusDoTitulo: 'aberto' } as const;

  it('com titulos.editar e parcela agendável → agendar', () => {
    expect(acoesDaParcela(aberta, atorCom('titulos.editar', 'titulos.ver'))).toEqual(['agendar']);
  });

  it('sem titulos.editar (leitura, aprovador) → vazia', () => {
    expect(acoesDaParcela(aberta, atorCom('titulos.ver', 'titulos.aprovar'))).toEqual([]);
  });

  it('parcela liquidada ou cancelada, ou título cancelado → vazia', () => {
    const ator = atorCom('titulos.editar');
    expect(acoesDaParcela({ statusDaParcela: 'liquidada', statusDoTitulo: 'aberto' }, ator)).toEqual([]);
    expect(acoesDaParcela({ statusDaParcela: 'cancelada', statusDoTitulo: 'aberto' }, ator)).toEqual([]);
    expect(acoesDaParcela({ statusDaParcela: 'aberta', statusDoTitulo: 'cancelado' }, ator)).toEqual([]);
  });
});
