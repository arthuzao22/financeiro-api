import { describe, expect, it } from 'vitest';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { ConferirSaldos } from '../jobs/conferir-saldos.job.js';

interface Opcoes {
  /** Os passos que falham. */
  readonly quebra?: readonly string[];
  readonly alertar?: boolean;
}

interface Bancada {
  readonly job: ConferirSaldos;
  readonly passos: string[];
  readonly rastreador: RastreadorEmMemoria;
  readonly log: string[];
}

/** Três empresas: `a` e `c` com uma conta divergente, `b` íntegra. */
function montar({ quebra = [], alertar = true }: Opcoes = {}): Bancada {
  const passos: string[] = [];
  const passo = (nome: string): void => {
    passos.push(nome);
    if (quebra.includes(nome)) throw new Error(`quebrou ${nome}`);
  };
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comSistema = async (operacao) => {
    const resultado = await operacao(txInerte());
    passo('commit');
    return resultado;
  };
  class RastreadorNosPassos extends RastreadorEmMemoria {
    override alertar(...alerta: Parameters<RastreadorEmMemoria['alertar']>): void {
      passo(`alertar ${String(alerta[1].organizacaoId)}`);
      super.alertar(...alerta);
    }
  }
  const rastreador = new RastreadorNosPassos();
  const log: string[] = [];
  const job = new ConferirSaldos({
    banco,
    conferencia: {
      empresasComConta: async () => Promise.resolve(['a', 'b', 'c']),
      divergentes: async (_tx, empresa) => {
        passo(`ler ${empresa}`);
        return Promise.resolve(
          empresa === 'b' ? [] : [{ contaId: `conta-${empresa}`, diferenca: '98765.43' }],
        );
      },
    },
    aviso: {
      gravar: async (_tx, { organizacaoId, hoje }) => {
        passo(`avisar ${organizacaoId} ${hoje.paraTexto()}`);
        return Promise.resolve(alertar);
      },
    },
    logger: criarLogger('info', { write: (linha) => void log.push(linha) }),
    rastreador,
    agora: () => new Date('2026-12-24T02:59:59Z'),
  });
  return { job, passos, rastreador, log };
}

const DE_A = ['ler a', 'avisar a 2026-12-23', 'commit', 'alertar a'];
const DE_B = ['ler b', 'commit'];
const DE_C = ['ler c', 'avisar c 2026-12-23', 'commit', 'alertar c'];

describe('S6.10 · job saldos.conferir', () => {
  it('uma transação por empresa e o alerta só depois do COMMIT; divergência não é falha', async () => {
    const { job, passos, rastreador } = montar();
    await job.executar();
    expect([job.nome, job.agenda, job.retentativa]).toEqual([
      'saldos.conferir',
      '0 3 * * *',
      { tentativas: 2, intervaloSegundos: 300 },
    ]);
    expect(passos).toEqual(['commit', ...DE_A, ...DE_B, ...DE_C]);
    expect(rastreador.erros).toEqual([]);
  });

  it('aviso repetido não alerta, mas o log registra as contas, sem valores', async () => {
    const { job, rastreador, log } = montar({ alertar: false });
    await job.executar();
    expect(rastreador.alertas).toEqual([]);
    expect(log.map((linha): unknown => JSON.parse(linha))).toMatchObject([
      { organizacaoId: 'a', contaIds: ['conta-a'] },
      { organizacaoId: 'c', contaIds: ['conta-c'] },
    ]);
    expect(log.join('')).not.toContain('98765');
  });

  it('o alerta leva só ids e a quantidade', async () => {
    const { job, rastreador } = montar();
    await job.executar();
    expect(rastreador.alertas[0]).toEqual({
      mensagem: 'saldo de conta diferente do livro',
      contexto: { job: 'saldos.conferir', organizacaoId: 'a', quantidade: 1 },
    });
  });

  it.each(['ler a', 'avisar a 2026-12-23'])(
    'falha em "%s": as outras seguem e o job falha',
    async (falho) => {
      const { job, passos, rastreador } = montar({ quebra: [falho] });
      await expect(job.executar()).rejects.toThrow('saldos.conferir: 1 falha(s)');
      expect(passos.slice(passos.indexOf(falho) + 1)).toEqual([...DE_B, ...DE_C]);
      expect(rastreador.erros.map(({ contexto }) => contexto)).toEqual([
        { job: 'saldos.conferir', organizacaoId: 'a' },
      ]);
    },
  );
});
