import { describe, expect, it } from 'vitest';
import { ErroRegra } from '../../../shared/errors/index.js';
import { DataDeNegocio } from '../../valores/data-de-negocio.js';
import { Dinheiro } from '../../valores/dinheiro.js';
import { PoliticaDaConta } from '../politica-da-conta.js';

const politica = new PoliticaDaConta();
const HOJE = DataDeNegocio.deTexto('2026-12-16');

describe('PoliticaDaConta.recusaDataDeCorte (D48 b)', () => {
  it('hoje e passado são aceitos', () => {
    expect(politica.recusaDataDeCorte(HOJE, HOJE)).toBeNull();
    expect(politica.recusaDataDeCorte(DataDeNegocio.deTexto('2026-12-01'), HOJE)).toBeNull();
  });

  it('amanhã → 422 data_saldo_inicial_futura com o hoje', () => {
    const recusa = politica.recusaDataDeCorte(DataDeNegocio.deTexto('2026-12-17'), HOJE);
    expect(recusa).toBeInstanceOf(ErroRegra);
    expect(recusa).toMatchObject({ codigo: 'data_saldo_inicial_futura', detalhes: { hoje: '2026-12-16' } });
  });
});

describe('PoliticaDaConta.recusaAlteracao (D48 c, RN-01)', () => {
  it('RN-01: conta em uso recusa saldo, data e tipo com os campos', () => {
    const recusa = politica.recusaAlteracao({ camposProtegidos: ['tipo', 'saldoInicial'], emUso: true });
    expect(recusa).toMatchObject({ codigo: 'conta_em_uso', detalhes: { campos: ['tipo', 'saldoInicial'] } });
  });

  it('em uso sem mudar campo protegido (só nome ou trio) passa', () => {
    expect(politica.recusaAlteracao({ camposProtegidos: [], emUso: true })).toBeNull();
  });

  it('sem uso muda tudo', () => {
    const tudo = ['tipo', 'saldoInicial', 'dataSaldoInicial'] as const;
    expect(politica.recusaAlteracao({ camposProtegidos: tudo, emUso: false })).toBeNull();
  });
});

describe('PoliticaDaConta.recusaDesativar (D48 e)', () => {
  it('saldo 0 centavo → desativa', () => {
    expect(politica.recusaDesativar(Dinheiro.deCentavos(0n))).toBeNull();
  });

  it.each([
    [1n, '0.01'],
    [-1n, '-0.01'],
  ])('saldo %s centavo → 422 conta_com_saldo', (centavos, texto) => {
    const recusa = politica.recusaDesativar(Dinheiro.deCentavos(centavos));
    expect(recusa).toMatchObject({ codigo: 'conta_com_saldo', detalhes: { saldoAtual: texto } });
  });
});
