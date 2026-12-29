// S7.4 · o que se confere da prévia, das possíveis duplicadas e da justificativa, e em que ordem.
import { describe, expect, it } from 'vitest';
import { capturarAppError } from '../../../domain/estados/__tests__/capturar-app-error.js';
import { type ConfirmacaoAConferir, conferirConfirmacao } from '../services/regras-da-confirmacao.js';
import { ConfirmarImportacaoValidator } from '../validators/confirmar-importacao.validator.js';

const LIDA = { banco: '999', agencia: null, numero: '12345-6', tipo: 'CHECKING' };
const BOA: ConfirmacaoAConferir = {
  importacao: {
    contaSituacao: 'confere',
    contasDoArquivo: { lida: LIDA, outras: [] },
    contadores: { novas: 3, jaImportadas: 0, possiveisDuplicadas: 1, ignoradas: 1 },
  },
  conta: { escolhida: { tipo: 'banco', agencia: '0001', numero: '12345-6' } },
  escolha: { corteMudouLinhas: false, naoSaoDuplicadas: [] },
  entrada: { versao: 2, duplicadasAceitas: [4], justificativa: ' São duas tarifas ' },
};
const recusa = (mudanca: Partial<ConfirmacaoAConferir>): unknown[] => {
  const erro = capturarAppError(() => conferirConfirmacao({ ...BOA, ...mudanca }));
  return [erro.status, erro.codigo, erro.detalhes];
};
const comNumero = (numero: string): Pick<ConfirmacaoAConferir, 'conta'> => ({
  conta: { escolhida: { tipo: 'banco', agencia: '0001', numero } },
});

describe('conferirConfirmacao', () => {
  it('RN-17: devolve a justificativa aparada só com duplicada aceita', () => {
    expect(conferirConfirmacao(BOA)).toBe('São duas tarifas');
    const nenhuma = { ...BOA.entrada, duplicadasAceitas: [] };
    expect(conferirConfirmacao({ ...BOA, entrada: nenhuma })).toBeNull();
  });

  it('sem possível duplicada, o campo pode faltar', () => {
    const contadores = { ...BOA.importacao.contadores, possiveisDuplicadas: 0 };
    const importacao = { ...BOA.importacao, contadores };
    expect(conferirConfirmacao({ ...BOA, importacao, entrada: { versao: 2 } })).toBeNull();
  });

  it('corte que mudou linhas vem antes da falta de decisão', () => {
    const escolha = { corteMudouLinhas: true, naoSaoDuplicadas: [9] };
    expect(recusa({ escolha, entrada: { versao: 2 } })).toEqual([409, 'previa_desatualizada', {}]);
  });

  it('D98: a conta que passou a divergir desatualiza a prévia; a que já divergia, não', () => {
    expect(recusa(comNumero('8888-1'))).toEqual([409, 'previa_desatualizada', {}]);
    const importacao = { ...BOA.importacao, contaSituacao: 'diverge' as const };
    expect(conferirConfirmacao({ ...BOA, ...comNumero('8888-1'), importacao })).not.toBeNull();
  });

  it('RN-07c: sem decisão, posição que não é duplicada e justificativa curta, nesta ordem', () => {
    const escolha = { corteMudouLinhas: false, naoSaoDuplicadas: [1, 5] };
    expect(recusa({ escolha, entrada: { versao: 2 } })).toEqual([
      422,
      'duplicadas_sem_decisao',
      { quantidade: 1 },
    ]);
    const curta = { ...BOA.entrada, justificativa: '123456789' };
    expect(recusa({ escolha, entrada: curta })).toEqual([
      422,
      'linha_nao_e_possivel_duplicada',
      { posicoes: [1, 5] },
    ]);
    expect(recusa({ entrada: curta }).slice(0, 2)).toEqual([422, 'justificativa_obrigatoria']);
  });
});

describe('ConfirmarImportacaoValidator', () => {
  const validador = new ConfirmarImportacaoValidator();

  it.each([
    ['posição repetida', { duplicadasAceitas: [4, 4] }],
    ['posição zero', { duplicadasAceitas: [0] }],
    ['posição maior que o int4', { duplicadasAceitas: [2_147_483_648] }],
    ['posições demais', { duplicadasAceitas: Array.from({ length: 10_001 }, (_, i) => i + 1) }],
    ['justificativa de 501', { justificativa: 'x'.repeat(501) }],
    ['campo a mais', { linhas: [] }],
  ])('400: %s', (_nome, extra) => {
    expect(capturarAppError(() => validador.validar({ versao: 2, ...extra })).codigo).toBe('validacao');
  });

  it('a lista vazia não vira ausente', () => {
    expect(validador.validar({ versao: 2, duplicadasAceitas: [] }).duplicadasAceitas).toEqual([]);
    expect(validador.validar({ versao: 2 }).duplicadasAceitas).toBeUndefined();
  });
});
