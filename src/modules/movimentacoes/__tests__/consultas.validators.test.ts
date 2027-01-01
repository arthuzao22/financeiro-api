import { describe, expect, it } from 'vitest';
import { ErroValidacao } from '../../../shared/errors/index.js';
import type { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { ExtratoDaContaValidator } from '../validators/extrato-da-conta.validator.js';
import { ListarMovimentacoesValidator } from '../validators/listar-movimentacoes.validator.js';

/** Os campos do 400 `validacao`; qualquer outro erro (que seria 500) reprova. */
function camposRecusados(validador: ValidadorEntrada<unknown>, dados: object): unknown[] {
  try {
    validador.validar(dados);
  } catch (erro) {
    if (!(erro instanceof ErroValidacao)) throw erro;
    const { campos } = erro.detalhes;
    return Array.isArray(campos) ? campos.map((campo: { caminho: string }) => campo.caminho) : [];
  }
  return [];
}

describe('extrato (cenário 7)', () => {
  const extrato = new ExtratoDaContaValidator();

  it.each([
    [{ inicio: '2026-01-01', fim: '2027-01-01' }, []],
    [{ inicio: '2026-12-01', fim: '2026-12-01' }, []],
    [{ inicio: '2026-01-01', fim: '2027-01-02' }, ['fim']],
    [{ inicio: '0001-01-01', fim: '9999-12-31' }, ['fim']],
    [{ inicio: '2026-12-02', fim: '2026-12-01' }, ['fim']],
    [{ inicio: '2026-02-30', fim: '2026-12-01' }, ['inicio']],
    [{ inicio: '0000-01-01', fim: '2026-12-01' }, ['inicio']],
    [{ inicio: 'ontem', fim: 'hoje' }, ['inicio', 'fim']],
    [{ inicio: ['2026-12-01', '2026-12-02'], fim: '2026-12-31' }, ['inicio']],
    [{ fim: '2026-12-01' }, ['inicio']],
    [{ inicio: '2026-12-01', fim: '2026-12-31', cursor: 'x' }, ['']],
  ])('%j', (dados, campos) => {
    expect(camposRecusados(extrato, dados)).toEqual(campos);
  });
});

describe('lista', () => {
  const lista = new ListarMovimentacoesValidator();

  it('sem filtro, 50 por página', () => {
    expect(lista.validar({})).toEqual({ limite: 50 });
  });

  it.each([
    [{ inicio: '2026-12-01' }, []],
    [{ limite: '200', tipo: 'estorno', sentido: 'entrada', busca: '50%' }, []],
    [{ inicio: '2026-12-02', fim: '2026-12-01' }, ['fim']],
    [{ inicio: '2026-13-01', fim: '2026-12-01' }, ['inicio']],
    [{ limite: '201' }, ['limite']],
    [{ origem: 'conciliacao', conciliacaoId: '019b0000-0000-7000-8000-000000000001' }, []],
    [{ origem: 'extrato' }, ['origem']],
    [{ conciliacaoId: '1' }, ['conciliacaoId']],
    [{ situacaoConciliacao: 'nao_precisa', origem: 'conciliacao' }, []],
    [{ situacaoConciliacao: 'nao_conciliada' }, ['situacaoConciliacao']],
    [{ situacaoConciliacao: ['pendente', 'conciliada'] }, ['situacaoConciliacao']],
    [{ tipo: 'baixa' }, ['tipo']],
    [{ contaId: '1' }, ['contaId']],
    [{ busca: '' }, ['busca']],
    [{ busca: 'a'.repeat(101) }, ['busca']],
    [{ pessoaId: '1' }, ['']],
  ])('%j', (dados, campos) => {
    expect(camposRecusados(lista, dados)).toEqual(campos);
  });
});
