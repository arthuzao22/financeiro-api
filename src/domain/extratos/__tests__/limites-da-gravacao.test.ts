import { describe, expect, it } from 'vitest';
import type { ContaDoArquivo } from '../conta-do-arquivo.js';
import {
  avisosGravados,
  contasGravadas,
  descricaoGravada,
  MAXIMO_DA_DESCRICAO,
  MAXIMO_DAS_CONTAS_EM_BYTES,
} from '../limites-da-gravacao.js';

const conta = (numero: string): ContaDoArquivo => ({ banco: '999', agencia: '0001', numero, tipo: null });
const bytes = (valor: unknown): number => Buffer.byteLength(JSON.stringify(valor));

describe('descricaoGravada', () => {
  it('até 500 fica igual; acima, corta por caractere, sem partir emoji', () => {
    expect(descricaoGravada('TARIFA')).toBe('TARIFA');
    expect(descricaoGravada('a'.repeat(MAXIMO_DA_DESCRICAO))).toHaveLength(MAXIMO_DA_DESCRICAO);
    expect(descricaoGravada(`${'a'.repeat(499)}\u{1F600}b`)).toBe(`${'a'.repeat(499)}\u{1F600}`);
    // 300 emojis têm 600 unidades UTF-16, mas o banco conta 300.
    expect(descricaoGravada('\u{1F600}'.repeat(300))).toBe('\u{1F600}'.repeat(300));
  });
});

describe('contasGravadas', () => {
  it('poucas contas entram todas', () => {
    const outras = [conta('2'), conta('3')];
    expect(contasGravadas({ situacao: 'confere', doArquivo: conta('1'), outras })).toEqual({
      lida: conta('1'),
      outras,
    });
    expect(contasGravadas({ situacao: 'nao_informada', doArquivo: null, outras: [] })).toEqual({
      lida: null,
      outras: [],
    });
  });

  it('demais: ficam a lida e as primeiras que cabem em 8 KB, contando bytes', () => {
    const outras = Array.from({ length: 5_000 }, (_, i) => conta(`${'ç'.repeat(50)}${String(i)}`));
    const gravadas = contasGravadas({ situacao: 'diverge', doArquivo: conta('1'), outras });
    expect(gravadas.lida).toEqual(conta('1'));
    expect(gravadas.outras.length).toBeGreaterThan(20);
    expect(gravadas.outras).toEqual(outras.slice(0, gravadas.outras.length));
    expect(bytes(gravadas)).toBeLessThanOrEqual(MAXIMO_DAS_CONTAS_EM_BYTES);
  });
});

describe('avisosGravados', () => {
  const outras = Array.from({ length: 300 }, (_, i) => conta(`${'9'.repeat(55)}${String(i)}`));
  const comOutras = (quantas: number): Parameters<typeof avisosGravados>[0] => ({
    conta: { situacao: 'confere', doArquivo: conta('1'), outras: outras.slice(0, quantas) },
    avisos: ['lancamentos_pendentes'],
  });

  it('cabendo todas as contas, ficam os da leitura; cortadas, entra outras_contas_cortadas', () => {
    expect(avisosGravados(comOutras(2))).toEqual(['lancamentos_pendentes']);
    expect(avisosGravados(comOutras(300))).toEqual(['lancamentos_pendentes', 'outras_contas_cortadas']);
  });
});
