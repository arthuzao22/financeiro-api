import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { CamposDaConta, DadosDaConta } from '../repositories/contas.repository.js';
import {
  gruposQueMudam,
  protegidosQueMudam,
  retratoCompleto,
  retratoDaAlteracao,
} from '../services/retratos-da-conta.js';

const ATUAL: CamposDaConta = {
  tipo: 'banco',
  nome: 'Itaú',
  bancoCodigo: '341',
  agencia: '1234',
  conta: '98765-4',
  saldoInicial: Dinheiro.deTextoComSinal('-1500.00'),
  dataSaldoInicial: DataDeNegocio.deTexto('2026-12-01'),
};

function dadosCom(campos: CamposDaConta, versao = 4): DadosDaConta {
  return {
    id: '019b0000-0000-7000-8000-000000000001',
    campos,
    saldoAtual: Dinheiro.deTextoComSinal('-1470.00'),
    ativo: true,
    versao,
    criadoEm: new Date('2026-12-16T12:00:00.000Z'),
  };
}

/** O que a auditoria do PATCH grava em `depois` para a troca `atual → novo`. */
function depoisDa(novo: CamposDaConta): Readonly<Record<string, unknown>> {
  return retratoDaAlteracao(dadosCom(novo), gruposQueMudam(ATUAL, novo));
}

describe('retratos da conta (auditoria do PATCH, D48)', () => {
  it('nada muda: nenhum grupo, nenhum protegido, retrato só com a versao', () => {
    expect(gruposQueMudam(ATUAL, { ...ATUAL })).toHaveLength(0);
    expect(protegidosQueMudam(ATUAL, { ...ATUAL })).toEqual([]);
    expect(depoisDa({ ...ATUAL })).toEqual({ versao: 4 });
  });

  it('saldo igual em outra instância (mesmos centavos) não conta como mudança', () => {
    const novo = { ...ATUAL, saldoInicial: Dinheiro.deCentavos(-150000n) };
    expect(gruposQueMudam(ATUAL, novo)).toHaveLength(0);
  });

  it('só o nome: retrato com nome e versao; não é protegido', () => {
    const novo = { ...ATUAL, nome: 'Itaú PJ' };

    expect(gruposQueMudam(ATUAL, novo)).toHaveLength(1);
    expect(protegidosQueMudam(ATUAL, novo)).toEqual([]);
    expect(depoisDa(novo)).toEqual({ nome: 'Itaú PJ', versao: 4 });
  });

  it('nome que só troca maiúsculas conta como mudança', () => {
    const novo = { ...ATUAL, nome: 'ITAÚ' };
    expect(depoisDa(novo)).toEqual({ nome: 'ITAÚ', versao: 4 });
  });

  it('só a data: o retrato leva saldoInicial, dataSaldoInicial e saldoAtual juntos; protegido dataSaldoInicial', () => {
    const novo = { ...ATUAL, dataSaldoInicial: DataDeNegocio.deTexto('2026-11-01') };

    expect(protegidosQueMudam(ATUAL, novo)).toEqual(['dataSaldoInicial']);
    expect(depoisDa(novo)).toEqual({
      saldoInicial: '-1500.00',
      dataSaldoInicial: '2026-11-01',
      saldoAtual: '-1470.00',
      versao: 4,
    });
  });

  it('só o saldo: mesmo par no retrato; protegido saldoInicial', () => {
    const novo = { ...ATUAL, saldoInicial: Dinheiro.deTextoComSinal('250.00') };

    expect(protegidosQueMudam(ATUAL, novo)).toEqual(['saldoInicial']);
    expect(Object.keys(depoisDa(novo)).sort()).toEqual(
      ['dataSaldoInicial', 'saldoAtual', 'saldoInicial', 'versao'].sort(),
    );
  });

  it('só o trio com o mesmo tipo: sai com tipo e o trio; não é protegido', () => {
    const novo = { ...ATUAL, agencia: '4321', conta: '11111-1' };

    expect(protegidosQueMudam(ATUAL, novo)).toEqual([]);
    expect(depoisDa(novo)).toEqual({
      tipo: 'banco',
      bancoCodigo: '341',
      agencia: '4321',
      conta: '11111-1',
      versao: 4,
    });
  });

  it('tipo com o trio (banco → caixa, trio null): protegido tipo; retrato com tipo e trio null', () => {
    const novo: CamposDaConta = { ...ATUAL, tipo: 'caixa', bancoCodigo: null, agencia: null, conta: null };

    expect(protegidosQueMudam(ATUAL, novo)).toEqual(['tipo']);
    expect(depoisDa(novo)).toEqual({
      tipo: 'caixa',
      bancoCodigo: null,
      agencia: null,
      conta: null,
      versao: 4,
    });
  });

  it('tudo junto: três protegidos na ordem do D48 c e os três grupos no retrato', () => {
    const novo: CamposDaConta = {
      tipo: 'aplicacao',
      nome: 'CDB',
      bancoCodigo: '341',
      agencia: '1234',
      conta: '98765-4',
      saldoInicial: Dinheiro.deCentavos(1n),
      dataSaldoInicial: DataDeNegocio.deTexto('2026-10-01'),
    };

    expect(gruposQueMudam(ATUAL, novo)).toHaveLength(3);
    expect(protegidosQueMudam(ATUAL, novo)).toEqual(['tipo', 'saldoInicial', 'dataSaldoInicial']);
    expect(depoisDa(novo)).toMatchObject({ nome: 'CDB', tipo: 'aplicacao', saldoInicial: '0.01', versao: 4 });
  });

  it('versao sempre presente; o retrato lê a linha recebida (antes = atual, depois = relida)', () => {
    expect(retratoDaAlteracao(dadosCom(ATUAL, 1), [])).toEqual({ versao: 1 });
    expect(retratoDaAlteracao(dadosCom(ATUAL, 9), gruposQueMudam(ATUAL, { ...ATUAL, nome: 'X' }))).toEqual({
      nome: 'Itaú',
      versao: 9,
    });
  });

  it('retratoCompleto: a conta inteira com ativo e versao', () => {
    expect(retratoCompleto(dadosCom(ATUAL, 1))).toEqual({
      nome: 'Itaú',
      saldoInicial: '-1500.00',
      dataSaldoInicial: '2026-12-01',
      saldoAtual: '-1470.00',
      tipo: 'banco',
      bancoCodigo: '341',
      agencia: '1234',
      conta: '98765-4',
      versao: 1,
      ativo: true,
    });
  });
});
