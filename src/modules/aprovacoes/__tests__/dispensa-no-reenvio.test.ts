import { describe, expect, it } from 'vitest';
import { montarRegra, type RegraDeAprovacao } from '../../../domain/aprovacoes/regra-de-aprovacao.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { REGRA, titulo } from '../../titulos/__tests__/bancada-da-edicao.js';
import type { RegraGravada, ResultadoDaAlcada } from '../services/alcada.service.js';
import { DispensaNoReenvioService } from '../services/dispensa-no-reenvio.service.js';

const COM_REGRA: ResultadoDaAlcada = { situacao: 'com_regra', regra: REGRA };
const SEM_REGRA: ResultadoDaAlcada = { situacao: 'sem_regra', regra: null };
const REENVIADO = { organizacaoId: 'empresa', tituloId: 'titulo', titulo: titulo({ status: 'rejeitado' }) };
/** A regra da rejeição: outra que não a de hoje, para provar qual delas é conferida. */
const REJEITOU = montarRegra({ ...REGRA, id: 'r0', nome: 'Antiga' });

interface Montada {
  readonly cumprir: (alcada: ResultadoDaAlcada) => Promise<RegraGravada | null>;
  readonly passos: readonly string[];
  readonly conferidas: readonly RegraDeAprovacao[];
}

function montar({ contratada = true, cabe = false } = {}): Montada {
  const passos: string[] = [];
  const conferidas: RegraDeAprovacao[] = [];
  const service = new DispensaNoReenvioService({
    alcada: {
      contratada: async () => {
        passos.push('módulo');
        return Promise.resolve(contratada);
      },
      cabeNa: async (_tx, consulta, regra) => {
        expect(consulta).toEqual({ organizacaoId: 'empresa', titulo: REENVIADO.titulo });
        passos.push('cabe na rejeitada');
        conferidas.push(regra);
        return Promise.resolve(cabe);
      },
    },
    rejeitadas: {
      daUltima: async (_tx, { tituloId }) => {
        passos.push(`última de ${tituloId}`);
        return Promise.resolve(REJEITOU);
      },
    },
  });
  const cumprir = async (alcada: ResultadoDaAlcada): Promise<RegraGravada | null> =>
    service.regraACumprir(txInerte(), REENVIADO, alcada);
  return { cumprir, passos, conferidas };
}

const DA_REJEITADA = ['última de titulo', 'cabe na rejeitada'];

describe('DispensaNoReenvioService (D61 f, D64 g)', () => {
  it('cai numa regra, módulo contratado → a regra, sem olhar a rejeição', async () => {
    const { cumprir, passos } = montar({ cabe: true });
    expect(await cumprir(COM_REGRA)).toBe(REGRA);
    expect(passos).toEqual(['módulo']);
  });

  it('cai numa regra, módulo não contratado → 422 aprovacoes_desligadas, nunca dispensa', async () => {
    const { cumprir, passos } = montar({ contratada: false });
    await expect(cumprir(COM_REGRA)).rejects.toMatchObject({ status: 422, codigo: 'aprovacoes_desligadas' });
    expect(passos).toEqual(['módulo']);
  });

  it.each([true, false])(
    'nenhuma regra de hoje, mas cabe na que rejeitou (contratado: %s) → 422 sem_regra_aplicavel',
    async (contratada) => {
      const { cumprir, passos, conferidas } = montar({ contratada, cabe: true });
      await expect(cumprir(SEM_REGRA)).rejects.toMatchObject({ status: 422, codigo: 'sem_regra_aplicavel' });
      expect(passos).toEqual(DA_REJEITADA);
      expect(conferidas).toEqual([REJEITOU]);
    },
  );

  it.each([true, false])(
    'nenhuma regra, nem a que rejeitou (contratado: %s) → null = dispensado',
    async (contratada) => {
      const { cumprir, passos } = montar({ contratada });
      expect(await cumprir(SEM_REGRA)).toBeNull();
      expect(passos).toEqual(DA_REJEITADA);
    },
  );

  it.each([null, 'modulo_desligado'] as const)(
    'regras não consultadas (situação %s) → erro nosso, nunca dispensa',
    async (situacao) => {
      const { cumprir, passos } = montar();
      await expect(cumprir({ situacao, regra: null })).rejects.toThrow('sem consultar as regras');
      expect(passos).toEqual([]);
    },
  );
});
