import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { ContaMapper } from '../mappers/conta.mapper.js';
import { ContaFinanceiraSchema } from '../openapi/contas.respostas.js';
import type { DadosDaConta } from '../repositories/contas.repository.js';

const mapper = new ContaMapper();
const ORG = '019b0000-0000-7000-8000-0000000000aa';

function atorCom(papel: Papel): Ator {
  return Ator.doVinculo(
    { usuarioId: '019b0000-0000-7000-8000-00000000000a', organizacaoId: ORG, papel },
    ModulosAtivos.semAssinatura(),
  );
}

function dados(ativo: boolean, saldoAtual: bigint): DadosDaConta {
  return {
    id: '019b0000-0000-7000-8000-000000000001',
    campos: {
      tipo: 'banco',
      nome: 'Itaú',
      bancoCodigo: '341',
      agencia: '1234',
      conta: '98765-4',
      saldoInicial: Dinheiro.deTextoComSinal('-1500.00'),
      dataSaldoInicial: DataDeNegocio.deTexto('2026-12-01'),
    },
    saldoAtual: Dinheiro.deCentavos(saldoAtual),
    ativo,
    versao: 3,
    criadoEm: new Date('2026-12-16T12:00:00.000Z'),
  };
}

describe('ContaMapper', () => {
  it('dinheiro com sinal e 2 casas, data AAAA-MM-DD, emUso; bate com o contrato', () => {
    const dto = mapper.paraDto(dados(true, -150000n), atorCom('admin_empresa'), true);
    expect(dto).toMatchObject({
      saldoInicial: '-1500.00',
      saldoAtual: '-1500.00',
      dataSaldoInicial: '2026-12-01',
      bancoCodigo: '341',
      emUso: true,
      criadoEm: '2026-12-16T12:00:00.000Z',
    });
    expect(ContaFinanceiraSchema.strict().parse(dto)).toEqual(dto);
  });

  it('saldo zero sai "0.00" (nunca "-0.00")', () => {
    const dto = mapper.paraDto(dados(true, 0n), atorCom('admin_empresa'), false);
    expect(dto.saldoAtual).toBe('0.00');
  });

  it('acoesPermitidas: ativa com saldo zero, ativa com saldo, inativa, sem gerenciar', () => {
    const admin = atorCom('admin_empresa');
    expect(mapper.paraDto(dados(true, 0n), admin, false).acoesPermitidas).toEqual(['alterar', 'desativar']);
    expect(mapper.paraDto(dados(true, 1n), admin, false).acoesPermitidas).toEqual(['alterar']);
    expect(mapper.paraDto(dados(true, -1n), admin, false).acoesPermitidas).toEqual(['alterar']);
    expect(mapper.paraDto(dados(false, 1n), admin, false).acoesPermitidas).toEqual(['alterar', 'ativar']);
    expect(mapper.paraDto(dados(true, 0n), atorCom('leitura'), false).acoesPermitidas).toEqual([]);
  });
});
