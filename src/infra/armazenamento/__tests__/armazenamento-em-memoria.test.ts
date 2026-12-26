// O dublê precisa falhar onde o de verdade falharia: teste que passa por causa dele não prova nada.
import { describe, expect, it } from 'vitest';
import { ArmazenamentoEmMemoria } from './armazenamento-em-memoria.js';

const MIME = 'text/csv';

describe('armazenamento em memória', () => {
  it('com conteúdo, o tamanho é o dele', async () => {
    const armazenamento = new ArmazenamentoEmMemoria();
    armazenamento.simularEnvio('a', { mime: MIME, conteudo: Uint8Array.of(1, 2, 3) });
    expect(await armazenamento.consultar('a')).toEqual({ mime: MIME, tamanhoBytes: 3 });
    expect(await armazenamento.ler('a', 3)).toEqual({ tipo: 'lido', bytes: Uint8Array.of(1, 2, 3) });
    expect(await armazenamento.ler('a', 2)).toEqual({ tipo: 'grande_demais' });
  });

  it('sem conteúdo, ler falha dizendo o que falta', async () => {
    const armazenamento = new ArmazenamentoEmMemoria();
    armazenamento.simularEnvio('a', { mime: MIME, tamanhoBytes: 3 });
    expect(await armazenamento.consultar('a')).toEqual({ mime: MIME, tamanhoBytes: 3 });
    await expect(armazenamento.ler('a', 3)).rejects.toThrow('simularEnvio sem conteudo');
  });

  it('com a queda simulada, ler responde como o de verdade fora do ar', async () => {
    const armazenamento = new ArmazenamentoEmMemoria();
    armazenamento.simularQueda();
    await expect(armazenamento.ler('a', 3)).rejects.toMatchObject({ codigo: 'armazenamento_indisponivel' });
  });
});
