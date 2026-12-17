import { describe, expect, it } from 'vitest';
import type { Permissao } from '../../permissoes/catalogo.js';
import type { AtorDaTransicao } from '../../estados/tipos.js';
import { ErroRegra, ErroTransicao } from '../../../shared/errors/index.js';
import { maquinaDoTitulo } from '../titulo.maquina.js';
import { maquinaDaParcela } from '../parcela.maquina.js';
import { estaVencida, situacaoApos } from '../situacao-da-parcela.js';
import { centavos, data } from './apoio.js';

const SISTEMA: AtorDaTransicao = { usuarioId: null, pode: () => false };
const atorCom = (...permissoes: Permissao[]): AtorDaTransicao => ({
  usuarioId: 'u1',
  pode: (permissao) => permissoes.includes(permissao),
});

describe('Máquina do título (D50 e)', () => {
  it('cancelar sem baixas: aberto → cancelado, exige justificativa', () => {
    const para = maquinaDoTitulo.destino({
      acao: 'cancelar',
      estado: 'aberto',
      contexto: { temBaixas: false },
      ator: atorCom('titulos.cancelar'),
      origem: 'painel',
    });
    expect(para).toBe('cancelado');
    expect(maquinaDoTitulo.exigeJustificativa('cancelar')).toBe(true);
    expect(maquinaDoTitulo.ehFinal('cancelado')).toBe(true);
  });

  it('RN-05: cancelar com baixas → 422 titulo_com_baixas', () => {
    const pedido = {
      acao: 'cancelar' as const,
      estado: 'aberto' as const,
      contexto: { temBaixas: true },
      ator: atorCom('titulos.cancelar'),
      origem: 'painel' as const,
    };
    expect(() => maquinaDoTitulo.destino(pedido)).toThrow(ErroRegra);
  });

  it('cancelar título liquidado → transicao_invalida', () => {
    const pedido = {
      acao: 'cancelar' as const,
      estado: 'liquidado' as const,
      contexto: { temBaixas: false },
      ator: atorCom('titulos.cancelar'),
      origem: 'painel' as const,
    };
    expect(() => maquinaDoTitulo.destino(pedido)).toThrow(ErroTransicao);
  });

  it('acoesPermitidas do painel: rejeitado → reenviar e cancelar; aberto → cancelar', () => {
    const consulta = { contexto: { temBaixas: false }, ator: atorCom('titulos.editar', 'titulos.cancelar') };
    const acoes = (estado: 'rejeitado' | 'aberto' | 'liquidado'): string[] =>
      maquinaDoTitulo.acoesPermitidas({ ...consulta, estado, origem: 'painel' });
    expect(acoes('rejeitado')).toEqual(['reenviar', 'cancelar']);
    expect(acoes('aberto')).toEqual(['cancelar']);
    expect(acoes('liquidado')).toEqual([]);
  });
});

describe('Máquina da parcela e situacaoApos (RN-13, D50 e)', () => {
  it('RN-13: 100000 com baixas 40000 e 60000 → aberta → parcial → liquidada; estornos voltam', () => {
    const valor = centavos(100000);
    expect(situacaoApos({ valorBaixado: centavos(0), valor })).toBe('aberta');
    expect(situacaoApos({ valorBaixado: centavos(40000), valor })).toBe('parcial');
    expect(situacaoApos({ valorBaixado: centavos(100000), valor })).toBe('liquidada');
    const pedido = { contexto: null, ator: SISTEMA, origem: 'sistema' as const };
    expect(maquinaDaParcela.destino({ ...pedido, acao: 'baixar_parcial', estado: 'aberta' })).toBe('parcial');
    expect(maquinaDaParcela.destino({ ...pedido, acao: 'liquidar', estado: 'parcial' })).toBe('liquidada');
    expect(maquinaDaParcela.destino({ ...pedido, acao: 'estornar_para_parcial', estado: 'liquidada' })).toBe(
      'parcial',
    );
    expect(maquinaDaParcela.destino({ ...pedido, acao: 'estornar_para_aberta', estado: 'parcial' })).toBe(
      'aberta',
    );
  });

  it('RN-13: principal acima do valor é erro de programação', () => {
    expect(() => situacaoApos({ valorBaixado: centavos(2), valor: centavos(1) })).toThrow(Error);
  });

  it('cancelar parcela parcial → transicao_invalida; ações só do sistema', () => {
    const pedido = { contexto: null, ator: SISTEMA, origem: 'sistema' as const };
    expect(() => maquinaDaParcela.destino({ ...pedido, acao: 'cancelar', estado: 'parcial' })).toThrow(
      ErroTransicao,
    );
    expect(maquinaDaParcela.acoesPermitidas({ ...pedido, estado: 'aberta', origem: 'painel' })).toEqual([]);
  });

  it('vencida é calculada: aberta|parcial com vencimento antes de hoje', () => {
    const hoje = data('2027-03-10');
    expect(estaVencida({ status: 'parcial', vencimento: data('2027-03-09') }, hoje)).toBe(true);
    expect(estaVencida({ status: 'aberta', vencimento: data('2027-03-10') }, hoje)).toBe(false);
    expect(estaVencida({ status: 'liquidada', vencimento: data('2027-03-01') }, hoje)).toBe(false);
  });
});
