import { describe, expect, it } from 'vitest';
import type { AtorDaTransicao, Origem } from '../../estados/tipos.js';
import type { Permissao } from '../../permissoes/catalogo.js';
import {
  type AcaoDaRecorrencia,
  ACOES_DA_RECORRENCIA,
  maquinaDaRecorrencia as maquina,
  STATUS_DA_RECORRENCIA,
  type StatusDaRecorrencia,
} from '../recorrencia.maquina.js';

interface Caso {
  readonly estado: StatusDaRecorrencia;
  readonly acao: AcaoDaRecorrencia;
  readonly origem?: Origem;
  readonly temProximaData?: boolean;
  readonly permissao?: Permissao;
}

const atorCom = (permissao: Permissao): AtorDaTransicao => ({
  usuarioId: 'ana',
  pode: (pedida) => pedida === permissao,
});
const origemDa = (acao: AcaoDaRecorrencia): Origem => (acao === 'encerrar' ? 'sistema' : 'painel');
const destino = ({ estado, acao, permissao = 'recorrencias.gerenciar', ...resto }: Caso): string =>
  maquina.destino({
    acao,
    estado,
    origem: resto.origem ?? origemDa(acao),
    ator: atorCom(permissao),
    contexto: { temProximaData: resto.temProximaData ?? acao !== 'encerrar' },
  });
const comCodigo = (codigo: string): unknown => expect.objectContaining({ codigo });

const VALIDAS: readonly (readonly [StatusDaRecorrencia, AcaoDaRecorrencia, StatusDaRecorrencia])[] = [
  ['ativa', 'pausar', 'pausada'],
  ['pausada', 'retomar', 'ativa'],
  ['ativa', 'cancelar', 'cancelada'],
  ['pausada', 'cancelar', 'cancelada'],
  ['ativa', 'encerrar', 'encerrada'],
];
const ehValida = (estado: string, acao: string): boolean =>
  VALIDAS.some(([de, qual]) => de === estado && qual === acao);
const INVALIDAS = STATUS_DA_RECORRENCIA.flatMap((estado) =>
  ACOES_DA_RECORRENCIA.filter((acao) => !ehValida(estado, acao)).map((acao) => [estado, acao] as const),
);

describe('Máquina da recorrência', () => {
  it.each(VALIDAS)('%s --%s--> %s', (estado, acao, esperado) => {
    expect(destino({ estado, acao })).toBe(esperado);
  });

  it.each(INVALIDAS)('%s não aceita %s', (estado, acao) => {
    expect(() => destino({ estado, acao })).toThrow(comCodigo('transicao_invalida'));
  });

  it('só retoma se ainda há data, e só encerra se não há', () => {
    expect(() => destino({ estado: 'pausada', acao: 'retomar', temProximaData: false })).toThrow(
      comCodigo('recorrencia_sem_proxima_data'),
    );
    expect(() => destino({ estado: 'ativa', acao: 'encerrar', temProximaData: true })).toThrow(
      comCodigo('recorrencia_com_proxima_data'),
    );
  });

  it('a pessoa não encerra, o sistema não pausa, e sem a permissão não se faz nada', () => {
    expect(() => destino({ estado: 'ativa', acao: 'encerrar', origem: 'painel' })).toThrow(
      comCodigo('origem_nao_permitida'),
    );
    expect(() => destino({ estado: 'ativa', acao: 'pausar', origem: 'sistema' })).toThrow(
      comCodigo('origem_nao_permitida'),
    );
    for (const [estado, acao] of VALIDAS.filter(([, qual]) => qual !== 'encerrar')) {
      expect(() => destino({ estado, acao, permissao: 'titulos.ver' })).toThrow(comCodigo('sem_permissao'));
    }
  });

  it('cancelada e encerrada são finais; nenhuma ação pede justificativa', () => {
    expect(STATUS_DA_RECORRENCIA.filter((estado) => maquina.ehFinal(estado))).toEqual([
      'cancelada',
      'encerrada',
    ]);
    expect(ACOES_DA_RECORRENCIA.some((acao) => maquina.exigeJustificativa(acao))).toBe(false);
  });
});
