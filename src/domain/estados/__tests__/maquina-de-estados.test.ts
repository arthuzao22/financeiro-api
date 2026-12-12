import { describe, expect, it } from 'vitest';
import { ErroPermissao, ErroRegra, ErroTransicao, ErroValidacao } from '../../../shared/errors/index.js';
import { MaquinaDeEstados } from '../maquina-de-estados.js';
import type { Origem } from '../tipos.js';
import { capturarAppError } from './capturar-app-error.js';
import {
  atorCom,
  COM_PENDENCIAS,
  maquinaExemplo,
  SEM_PENDENCIAS,
  SISTEMA,
  type AcaoExemplo,
} from './maquina-de-exemplo.js';

const gestor = atorCom('exemplos.fechar', 'exemplos.cancelar');
const semPermissoes = atorCom();
const painel = { ator: gestor, origem: 'painel', contexto: SEM_PENDENCIAS } as const;

describe('MaquinaDeEstados (máquina de exemplo)', () => {
  it('destino: transição válida devolve o estado de destino', () => {
    expect(maquinaExemplo.destino({ ...painel, acao: 'fechar', estado: 'aberto' })).toBe('fechado');
    expect(maquinaExemplo.destino({ ...painel, acao: 'cancelar', estado: 'aberto' })).toBe('cancelado');
    expect(maquinaExemplo.destino({ ...painel, acao: 'cancelar', estado: 'fechado' })).toBe('cancelado');
    expect(
      maquinaExemplo.destino({ ...painel, origem: 'integracao', acao: 'reabrir', estado: 'fechado' }),
    ).toBe('aberto');
  });

  it('destino: ação desconhecida → 400 acao_desconhecida', () => {
    const maquinaSemAcoes = new MaquinaDeEstados<'a', AcaoExemplo, null>({
      nome: 'vazia',
      estados: ['a'],
      finais: [],
      transicoes: [],
    });
    const erro = capturarAppError(() =>
      maquinaSemAcoes.destino({
        acao: 'fechar',
        estado: 'a',
        ator: gestor,
        origem: 'painel',
        contexto: null,
      }),
    );
    expect(erro).toBeInstanceOf(ErroValidacao);
    expect(erro.status).toBe(400);
    expect(erro.codigo).toBe('acao_desconhecida');
  });

  it('destino: estado de origem inválido → 409 transicao_invalida com maquina, acao e de', () => {
    const erro = capturarAppError(() =>
      maquinaExemplo.destino({ ...painel, acao: 'fechar', estado: 'fechado' }),
    );
    expect(erro).toBeInstanceOf(ErroTransicao);
    expect(erro.status).toBe(409);
    expect(erro.codigo).toBe('transicao_invalida');
    expect(erro.detalhes).toEqual({ maquina: 'exemplo', acao: 'fechar', de: 'fechado' });
  });

  it('destino: estado final não sai por nenhuma ação', () => {
    for (const acao of ['fechar', 'cancelar', 'anotar'] as const) {
      const erro = capturarAppError(() => maquinaExemplo.destino({ ...painel, acao, estado: 'cancelado' }));
      expect(erro.codigo).toBe('transicao_invalida');
    }
  });

  it.each<[AcaoExemplo, Origem]>([
    ['cancelar', 'sistema'],
    ['cancelar', 'integracao'],
    ['reabrir', 'painel'],
    ['fechar', 'integracao'],
  ])('destino: %s pela origem %s → 403 origem_nao_permitida', (acao, origem) => {
    const estado = acao === 'reabrir' ? 'fechado' : 'aberto';
    const erro = capturarAppError(() => maquinaExemplo.destino({ ...painel, origem, acao, estado }));
    expect(erro).toBeInstanceOf(ErroPermissao);
    expect(erro.status).toBe(403);
    expect(erro.codigo).toBe('origem_nao_permitida');
    expect(erro.detalhes).toEqual({ origem });
  });

  it('destino: origem é conferida antes da permissão', () => {
    const erro = capturarAppError(() =>
      maquinaExemplo.destino({
        ...painel,
        ator: semPermissoes,
        origem: 'sistema',
        acao: 'cancelar',
        estado: 'aberto',
      }),
    );
    expect(erro.codigo).toBe('origem_nao_permitida');
  });

  it('destino: painel sem a permissão da transição → 403 sem_permissao com a permissão exigida', () => {
    const erro = capturarAppError(() =>
      maquinaExemplo.destino({
        ...painel,
        ator: atorCom('exemplos.fechar'),
        acao: 'cancelar',
        estado: 'aberto',
      }),
    );
    expect(erro).toBeInstanceOf(ErroPermissao);
    expect(erro.status).toBe(403);
    expect(erro.codigo).toBe('sem_permissao');
    expect(erro.detalhes).toEqual({ permissao: 'exemplos.cancelar' });
  });

  it('destino: origem sistema ignora a permissão do papel', () => {
    expect(
      maquinaExemplo.destino({
        ...painel,
        ator: SISTEMA,
        origem: 'sistema',
        acao: 'fechar',
        estado: 'aberto',
      }),
    ).toBe('fechado');
  });

  it('destino: transição sem permissão declarada vale para qualquer ator do painel', () => {
    expect(
      maquinaExemplo.destino({ ...painel, ator: semPermissoes, acao: 'anotar', estado: 'fechado' }),
    ).toBe('aberto');
  });

  it('destino: guard que recusa → 422 com o código do guard', () => {
    const erro = capturarAppError(() =>
      maquinaExemplo.destino({ ...painel, contexto: COM_PENDENCIAS, acao: 'fechar', estado: 'aberto' }),
    );
    expect(erro).toBeInstanceOf(ErroRegra);
    expect(erro.status).toBe(422);
    expect(erro.codigo).toBe('exemplo_com_pendencias');
  });

  it('destino: guard vale também para a origem sistema', () => {
    const erro = capturarAppError(() =>
      maquinaExemplo.destino({
        ator: SISTEMA,
        origem: 'sistema',
        contexto: COM_PENDENCIAS,
        acao: 'fechar',
        estado: 'aberto',
      }),
    );
    expect(erro.codigo).toBe('exemplo_com_pendencias');
  });

  it('destino: permissão é conferida antes do guard', () => {
    const erro = capturarAppError(() =>
      maquinaExemplo.destino({
        ...painel,
        ator: semPermissoes,
        contexto: COM_PENDENCIAS,
        acao: 'fechar',
        estado: 'aberto',
      }),
    );
    expect(erro.codigo).toBe('sem_permissao');
  });

  it('estado: converte o texto lido do banco num estado conhecido', () => {
    expect(maquinaExemplo.estado('fechado')).toBe('fechado');
  });

  it.each(['', 'ABERTO', 'excluido'])('estado: texto %j → 400 estado_desconhecido', (valor) => {
    const erro = capturarAppError(() => maquinaExemplo.estado(valor));
    expect(erro).toBeInstanceOf(ErroValidacao);
    expect(erro.status).toBe(400);
    expect(erro.codigo).toBe('estado_desconhecido');
  });

  it('acoesPermitidas: gestor no painel, aberto e sem pendências: fechar, cancelar e anotar', () => {
    expect(maquinaExemplo.acoesPermitidas({ ...painel, estado: 'aberto' })).toEqual([
      'fechar',
      'cancelar',
      'anotar',
    ]);
  });

  it('acoesPermitidas: filtra pelo guard sem lançar', () => {
    expect(maquinaExemplo.acoesPermitidas({ ...painel, contexto: COM_PENDENCIAS, estado: 'aberto' })).toEqual(
      ['cancelar', 'anotar'],
    );
  });

  it('acoesPermitidas: filtra pela permissão do papel sem lançar', () => {
    expect(maquinaExemplo.acoesPermitidas({ ...painel, ator: semPermissoes, estado: 'aberto' })).toEqual([
      'anotar',
    ]);
  });

  it('acoesPermitidas: filtra pela origem e ignora a permissão fora do painel', () => {
    expect(
      maquinaExemplo.acoesPermitidas({ ...painel, ator: SISTEMA, origem: 'sistema', estado: 'aberto' }),
    ).toEqual(['fechar']);
    expect(maquinaExemplo.acoesPermitidas({ ...painel, origem: 'integracao', estado: 'fechado' })).toEqual([
      'reabrir',
    ]);
  });

  it('acoesPermitidas: filtra pelo estado de origem e devolve vazio no estado final', () => {
    expect(maquinaExemplo.acoesPermitidas({ ...painel, estado: 'fechado' })).toEqual(['cancelar', 'anotar']);
    expect(maquinaExemplo.acoesPermitidas({ ...painel, estado: 'cancelado' })).toEqual([]);
  });

  it('exigeJustificativa: RN-17: cancelar exige justificativa; as demais não', () => {
    expect(maquinaExemplo.exigeJustificativa('cancelar')).toBe(true);
    expect(maquinaExemplo.exigeJustificativa('fechar')).toBe(false);
    expect(maquinaExemplo.exigeJustificativa('reabrir')).toBe(false);
  });

  it('ehFinal: só cancelado é final', () => {
    expect(maquinaExemplo.ehFinal('cancelado')).toBe(true);
    expect(maquinaExemplo.ehFinal('aberto')).toBe(false);
    expect(maquinaExemplo.ehFinal('fechado')).toBe(false);
  });

  it('expõe o nome da máquina', () => {
    expect(maquinaExemplo.nome).toBe('exemplo');
  });
});
