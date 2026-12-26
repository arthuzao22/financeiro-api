import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ErroValidacao } from '../../../shared/errors/index.js';
import type { ValidadorEntrada } from '../../../shared/validators/validador-entrada.js';
import { ListarParcelasValidator } from '../validators/listar-parcelas.validator.js';
import { ListarTitulosValidator } from '../validators/listar-titulos.validator.js';
import { TotaisDosTitulosValidator } from '../validators/totais-dos-titulos.validator.js';

const UUID = '019b0000-0000-7000-8000-000000000001';
const DetalhesDaValidacao = z.object({ campos: z.array(z.object({ caminho: z.string() })) });

function caminhos<T>(validador: ValidadorEntrada<T>, consulta: unknown): string[] {
  try {
    validador.validar(consulta);
  } catch (erro) {
    if (erro instanceof ErroValidacao) {
      return DetalhesDaValidacao.parse(erro.detalhes).campos.map((campo) => campo.caminho);
    }
    throw erro;
  }
  return [];
}

describe.each([
  ['ListarTitulosValidator', new ListarTitulosValidator()],
  ['TotaisDosTitulosValidator', new TotaisDosTitulosValidator()],
])('%s: competência inválida junto de uma válida', (_nome, validador) => {
  it.each([
    ['de inválida', { competenciaDe: '1999-01', competenciaAte: '2027-01' }, 'competenciaDe'],
    ['ate inválida', { competenciaDe: '2027-01', competenciaAte: '1999-01' }, 'competenciaAte'],
  ])('%s → 400 no campo dela', (_caso, consulta, caminho) => {
    expect(caminhos(validador, consulta)).toEqual([caminho]);
  });
});

describe('ListarTitulosValidator (D53)', () => {
  const validador = new ListarTitulosValidator();

  it('sem filtro: situacao nao_cancelados e limite padrão', () => {
    expect(validador.validar({})).toMatchObject({ situacao: 'nao_cancelados', limite: 50 });
  });

  it('converte vencidos, competências e apara a busca', () => {
    const entrada = validador.validar({
      vencidos: 'false',
      competenciaDe: '2027-01',
      competenciaAte: '2027-03',
      busca: '  50%  ',
      limite: '7',
    });
    expect(entrada.vencidos).toBe(false);
    expect(entrada.competenciaDe?.paraTexto()).toBe('2027-01');
    expect(entrada.competenciaAte?.paraTexto()).toBe('2027-03');
    expect(entrada.busca).toBe('50%');
    expect(entrada.limite).toBe(7);
  });

  it.each([
    ['campo desconhecido (raiz)', { ordem: 'vencimento' }, ''],
    ['situação fora da lista', { situacao: 'vencido' }, 'situacao'],
    ['vencidos que não é true/false', { vencidos: '1' }, 'vencidos'],
    ['data inválida', { vencimentoDe: '2027-02-30' }, 'vencimentoDe'],
    ['competência inválida', { competenciaDe: '2027-13' }, 'competenciaDe'],
    ['pessoaId que não é UUID', { pessoaId: 'x' }, 'pessoaId'],
    ['busca vazia depois de aparar', { busca: '   ' }, 'busca'],
    ['busca acima de 100', { busca: 'a'.repeat(101) }, 'busca'],
  ])('400 com %s', (_caso, consulta, caminho) => {
    expect(caminhos(validador, consulta)).toContain(caminho);
  });

  it('vencimentoDe depois de vencimentoAte → erro em vencimentoAte; o mesmo dia vale', () => {
    expect(caminhos(validador, { vencimentoDe: '2027-03-11', vencimentoAte: '2027-03-10' })).toEqual([
      'vencimentoAte',
    ]);
    expect(caminhos(validador, { vencimentoDe: '2027-03-10', vencimentoAte: '2027-03-10' })).toEqual([]);
  });

  it('competenciaDe depois de competenciaAte → erro em competenciaAte', () => {
    expect(caminhos(validador, { competenciaDe: '2027-04', competenciaAte: '2027-03' })).toEqual([
      'competenciaAte',
    ]);
  });
});

describe('TotaisDosTitulosValidator (D53 h)', () => {
  const validador = new TotaisDosTitulosValidator();

  it('aceita os filtros e recusa cursor e limite', () => {
    expect(validador.validar({ tipo: 'receber', situacao: 'todos' })).toMatchObject({
      tipo: 'receber',
      situacao: 'todos',
    });
    expect(caminhos(validador, { cursor: 'abc' })).toEqual(['']);
    expect(caminhos(validador, { limite: '10' })).toEqual(['']);
  });
});

describe('ListarParcelasValidator (D53 i, j)', () => {
  const validador = new ListarParcelasValidator();

  it('sem filtro: situacao em_aberto', () => {
    expect(validador.validar({})).toMatchObject({ situacao: 'em_aberto', limite: 50 });
  });

  it.each(['em_aberto', 'aberta', 'parcial'])('janela com situacao %s é aceita', (situacao) => {
    expect(validador.validar({ janela: 'semana', situacao, pessoaId: UUID })).toMatchObject({
      janela: 'semana',
      situacao,
    });
  });

  it.each(['liquidada', 'cancelada', 'todas'])(
    'D53 j: janela com situacao %s → 400 em janela',
    (situacao) => {
      expect(caminhos(validador, { janela: 'hoje', situacao })).toEqual(['janela']);
    },
  );

  it.each([{ vencimentoDe: '2027-03-01' }, { vencimentoAte: '2027-03-01' }])(
    'D53 j: janela com período → 400 em janela',
    (periodo) => {
      expect(caminhos(validador, { janela: 'vencidas', ...periodo })).toEqual(['janela']);
    },
  );

  it('período invertido → erro em vencimentoAte', () => {
    expect(caminhos(validador, { vencimentoDe: '2027-03-02', vencimentoAte: '2027-03-01' })).toEqual([
      'vencimentoAte',
    ]);
  });

  it.each([
    ['janela desconhecida', { janela: 'mes' }, 'janela'],
    ['campo desconhecido (raiz)', { categoriaId: UUID }, ''],
  ])('400 com %s', (_caso, consulta, caminho) => {
    expect(caminhos(validador, consulta)).toContain(caminho);
  });
});
