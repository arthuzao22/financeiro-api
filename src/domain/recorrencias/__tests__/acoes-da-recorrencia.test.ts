// S8.3c · `acoesPermitidas`: só o que a rota aceitaria.
import { describe, expect, it } from 'vitest';
import type { Permissao } from '../../permissoes/catalogo.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { acoesDaRecorrencia, type RecorrenciaNoPainel } from '../acoes-da-recorrencia.js';
import { MAXIMO_DE_VALORES } from '../valores-da-recorrencia.js';

const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const TODAS: readonly Permissao[] = [
  'recorrencias.gerenciar',
  'titulos.ver',
  'titulos.confirmar_duplicidade',
];
const ATIVA: RecorrenciaNoPainel = {
  status: 'ativa',
  frequencia: 'mensal',
  intervalo: null,
  diaDeReferencia: null,
  inicio: data('2027-01-10'),
  fim: data('2027-03-10'),
  ocorrenciasMax: null,
  ocorrenciasGeradas: 0,
  proximaData: data('2027-01-10'),
  bloqueio: null,
  valores: [1],
};

interface Caso extends Partial<RecorrenciaNoPainel> {
  readonly hoje?: string;
  readonly permissoes?: readonly Permissao[];
}
const acoes = ({ hoje = '2027-01-05', permissoes = TODAS, ...troca }: Caso = {}): string[] =>
  acoesDaRecorrencia(
    { ...ATIVA, ...troca },
    { ator: { usuarioId: 'ana', pode: (pedida) => permissoes.includes(pedida) }, hoje: data(hoje) },
  );
const DUPLICIDADE = { codigo: 'possivel_duplicidade' };

describe('acoesDaRecorrencia', () => {
  it('ativa, com e sem o bloqueio de duplicidade', () => {
    const daAtiva = ['editar', 'alterar_valor', 'pausar', 'cancelar', 'pular_data'];
    expect(acoes()).toEqual(daAtiva);
    expect(acoes({ bloqueio: { codigo: 'conta_inativa' } })).toEqual(daAtiva);
    expect(acoes({ bloqueio: DUPLICIDADE })).toEqual([...daAtiva, 'confirmar_duplicidade']);
    const atraso = { bloqueio: { codigo: 'atraso_a_conferir' } };
    expect(acoes(atraso)).toEqual([...daAtiva, 'gerar_atrasadas', 'pular_atrasadas']);
    expect(acoes({ ...atraso, permissoes: TODAS.slice(0, 1) })).toEqual([]);
  });

  it('pausada: retomar só enquanto sobra data', () => {
    const pausada = { status: 'pausada' } as const;
    expect(acoes({ ...pausada, hoje: '2027-03-10' })).toEqual([
      'editar',
      'alterar_valor',
      'retomar',
      'cancelar',
    ]);
    expect(acoes({ ...pausada, hoje: '2027-03-11' })).toEqual(['editar', 'alterar_valor', 'cancelar']);
  });

  it.each(['cancelada', 'encerrada'] as const)('%s: nenhuma', (status) => {
    expect(acoes({ status, proximaData: null })).toEqual([]);
  });

  it('sem recorrencias.gerenciar ou titulos.ver, nenhuma; sem a da duplicidade, só ela sai', () => {
    for (const falta of ['recorrencias.gerenciar', 'titulos.ver'] as const) {
      const permissoes = TODAS.filter((permissao) => permissao !== falta);
      expect(acoes({ permissoes, bloqueio: DUPLICIDADE })).toEqual([]);
    }
    const permissoes = TODAS.slice(0, 2);
    expect(acoes({ permissoes, bloqueio: DUPLICIDADE })).toEqual(acoes());
  });

  it('com o limite de valores, não inclui outro', () => {
    const valores = Array.from({ length: MAXIMO_DE_VALORES }, () => 1);
    expect(acoes({ valores })).not.toContain('alterar_valor');
  });
});
