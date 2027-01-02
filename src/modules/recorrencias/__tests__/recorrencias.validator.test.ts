import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErroValidacao } from '../../../shared/errors/index.js';
import type { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { CriarRecorrenciaValidator } from '../validators/criar-recorrencia.validator.js';
import { ListarRecorrenciasValidator } from '../validators/listar-recorrencias.validator.js';

const UUID = '019b0000-0000-7000-8000-00000000000a';
const CORPO = {
  tipo: 'pagar',
  pessoaId: UUID,
  descricao: 'Aluguel',
  rateio: [{ categoriaId: UUID, percentual: '100' }],
  valor: '1500.00',
  frequencia: 'mensal',
  inicio: '2027-02-10',
};
const ENCARGOS = { multa: '2', jurosAoMes: '1' };
const Detalhes = z.object({ campos: z.array(z.object({ caminho: z.string() })) });

function caminhos<T>(validador: ValidadorEntrada<T>, dados: unknown): string[] {
  try {
    validador.validar(dados);
  } catch (erro) {
    if (!(erro instanceof ErroValidacao)) throw erro;
    return Detalhes.parse(erro.detalhes).campos.map(({ caminho }) => caminho);
  }
  return [];
}

describe('CriarRecorrenciaValidator', () => {
  const validador = new CriarRecorrenciaValidator();

  it('o mínimo recebe os padrões', () => {
    expect(validador.validar(CORPO)).toMatchObject({
      contaPrevistaId: null,
      competencia: 'mes_do_vencimento',
      rateio: [{ centroDeCustoId: null }],
      encargos: null,
      intervalo: null,
      diaDeReferencia: null,
      fim: null,
      ocorrenciasMax: null,
      antecedenciaDias: 0,
    });
  });

  it('aceita os limites', () => {
    const encargos = { ...ENCARGOS, desconto: '1.00', descontoDias: 365 };
    const noLimite = { ...CORPO, encargos, diaDeReferencia: 31, ocorrenciasMax: 360, antecedenciaDias: 90 };
    expect(caminhos(validador, noLimite)).toEqual([]);
  });

  it.each([
    ['campo desconhecido', { status: 'ativa' }, ''],
    ['empresa no corpo', { organizacaoId: UUID }, ''],
    ['tipo fora da lista', { tipo: 'ambos' }, 'tipo'],
    ['valor em número', { valor: 1500 }, 'valor'],
    ['rateio vazio', { rateio: [] }, 'rateio'],
    ['101 linhas', { rateio: Array.from({ length: 101 }, () => CORPO.rateio[0]) }, 'rateio'],
    ['rateio por valor', { rateio: [{ categoriaId: UUID, valor: '1500.00' }] }, 'rateio.0'],
    ['competência "AAAA-MM"', { competencia: '2027-02' }, 'competencia'],
    ['desconto com data', { encargos: { ...ENCARGOS, descontoAte: '2027-02-01' } }, 'encargos'],
    ['prazo de 366 dias', { encargos: { ...ENCARGOS, descontoDias: 366 } }, 'encargos.descontoDias'],
    ['prazo negativo', { encargos: { ...ENCARGOS, descontoDias: -1 } }, 'encargos.descontoDias'],
    ['intervalo zero', { intervalo: { unidade: 'dias', quantidade: 0 } }, 'intervalo.quantidade'],
    ['dia 32', { diaDeReferencia: 32 }, 'diaDeReferencia'],
    ['361 ocorrências', { ocorrenciasMax: 361 }, 'ocorrenciasMax'],
    ['antecedência de 91 dias', { antecedenciaDias: 91 }, 'antecedenciaDias'],
    ['data que não existe', { inicio: '2027-02-30' }, 'inicio'],
  ])('400 com %s', (_caso, troca, caminho) => {
    expect(caminhos(validador, { ...CORPO, ...troca })).toContain(caminho);
  });
});

describe('ListarRecorrenciasValidator', () => {
  const validador = new ListarRecorrenciasValidator();

  it('sem filtro, só o limite padrão', () => {
    expect(validador.validar({})).toEqual({ limite: 50 });
  });

  it.each([
    ['campo desconhecido', { situacao: 'ativa' }, ''],
    ['status fora da lista', { status: 'todas' }, 'status'],
    ['tipo fora da lista', { tipo: 'ambos' }, 'tipo'],
    ['pessoaId que não é UUID', { pessoaId: 'x' }, 'pessoaId'],
    ['limite acima de 200', { limite: '201' }, 'limite'],
  ])('400 com %s', (_caso, consulta, caminho) => {
    expect(caminhos(validador, consulta)).toContain(caminho);
  });
});
