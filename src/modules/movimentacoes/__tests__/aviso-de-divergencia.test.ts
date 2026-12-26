import { describe, expect, it } from 'vitest';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { AvisoSemEmpresa } from '../../notificacoes/services/notificacoes.service.js';
import { AvisoDeDivergencia, chaveDaDivergencia, type Divergencia } from '../jobs/aviso-de-divergencia.js';

const C = { contaId: 'conta-c', diferenca: '0.01' };
const D = { contaId: 'conta-d', diferenca: '-98765.43' };

/** Padrão: C e D divergentes na empresa `a`, numa quarta-feira. */
const divergencia = (dados: Partial<Divergencia> = {}): Divergencia => ({
  organizacaoId: 'a',
  contas: [C, D],
  hoje: DataDeNegocio.deTexto('2026-12-23'),
  ...dados,
});
const em = (dia: string): string => chaveDaDivergencia(divergencia({ hoje: DataDeNegocio.deTexto(dia) }));

describe('chaveDaDivergencia', () => {
  const chave = chaveDaDivergencia(divergencia());

  it('não depende da ordem das contas', () => {
    expect(chaveDaDivergencia(divergencia({ contas: [D, C] }))).toBe(chave);
  });

  it('é a mesma de segunda a domingo e muda na segunda seguinte', () => {
    expect([em('2026-12-21'), em('2026-12-27')]).toEqual([chave, chave]);
    expect(em('2026-12-20')).not.toBe(chave);
    expect(em('2026-12-28')).not.toBe(chave);
  });

  it.each([
    ['conta nova', { contas: [C, D, { contaId: 'conta-e', diferenca: '0.01' }] }],
    ['diferença nova', { contas: [C, { ...D, diferenca: '-98765.42' }] }],
    ['sinal trocado', { contas: [{ ...C, diferenca: '-0.01' }, D] }],
    [
      'diferenças trocadas entre as contas',
      {
        contas: [
          { ...C, diferenca: D.diferenca },
          { ...D, diferenca: C.diferenca },
        ],
      },
    ],
    ['outra empresa', { organizacaoId: 'b' }],
  ])('muda com %s', (_caso, dados) => {
    expect(chaveDaDivergencia(divergencia(dados))).not.toBe(chave);
  });
});

interface Gravacao {
  readonly alertar: boolean;
  readonly avisos: AvisoSemEmpresa[];
}

/** `gravadas`: quantas linhas o service diz ter gravado. */
async function gravar(admins: string[], gravadas: number): Promise<Gravacao> {
  const avisos: AvisoSemEmpresa[] = [];
  const aviso = new AvisoDeDivergencia({
    admins: { adminsDaPlataforma: async () => Promise.resolve(admins) },
    notificacoes: {
      avisarSemEmpresa: async (_tx, novo) => {
        avisos.push(novo);
        return Promise.resolve(gravadas);
      },
    },
  });
  return { alertar: await aviso.gravar(txInerte(), divergencia()), avisos };
}

describe('AvisoDeDivergencia', () => {
  it('avisa os admins só com ids e a quantidade, e pede o alerta', async () => {
    const { alertar, avisos } = await gravar(['ana', 'bia'], 2);
    expect(alertar).toBe(true);
    expect(avisos).toMatchObject([
      {
        usuarioIds: ['ana', 'bia'],
        tipo: 'saldo_divergente',
        dados: { organizacaoId: 'a', quantidade: '2' },
        chave: chaveDaDivergencia(divergencia()),
      },
    ]);
    expect(JSON.stringify(avisos)).not.toMatch(/98765|0\.01/);
  });

  it('aviso que já existia não pede alerta', async () => {
    expect((await gravar(['ana'], 0)).alertar).toBe(false);
  });

  it('sem admin, nada a gravar e o alerta sai assim mesmo', async () => {
    expect(await gravar([], 0)).toEqual({ alertar: true, avisos: [] });
  });
});
