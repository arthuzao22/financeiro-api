import { describe, expect, it } from 'vitest';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import type { PessoaNaEmpresa } from '../../equipe/services/vinculos-da-empresa.service.js';
import { LembrarAprovacoes } from '../jobs/lembrar-aprovacoes.job.js';

const pessoa = (usuarioId: string): PessoaNaEmpresa => ({
  usuarioId,
  papel: 'aprovador',
  administrador: false,
  pode: () => true,
  poderiaSeReativado: () => true,
});

interface Bancada {
  readonly job: LembrarAprovacoes;
  readonly passos: string[];
  readonly rastreador: RastreadorEmMemoria;
}

/** Duas empresas, `a` e `b`, com dois aprovadores e duas pendentes cada. `quebra`: os passos que falham. */
function montar(quebra: readonly string[] = [], agora = '2026-12-23T11:00:00Z'): Bancada {
  const passos: string[] = [];
  const passo = async (nome: string): Promise<void> => {
    passos.push(nome);
    if (quebra.includes(nome)) throw new Error(`quebrou ${nome}`);
    await Promise.resolve();
  };
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comSistema = async (operacao) => operacao(txInerte());
  const rastreador = new RastreadorEmMemoria();
  const job = new LembrarAprovacoes({
    banco,
    lembretes: { empresasComPendente: async () => Promise.resolve(['a', 'b']) },
    pedidos: {
      aprovadores: async (empresa) => {
        await passo(`aprovadores ${empresa}`);
        return ['ana', 'bia'].map(pessoa);
      },
      daPessoa: async ({ organizacaoId, leitor }, data) =>
        passo(`pedir ${organizacaoId} ${leitor.usuarioId} ${data}`),
    },
    conferencia: {
      pendentes: async (organizacaoId) => {
        await passo(`ler ${organizacaoId}`);
        return ['1', '2'].map((id) => ({ organizacaoId, id }));
      },
      solicitacao: async ({ organizacaoId, id }) => passo(`conferir ${organizacaoId}${id}`),
    },
    logger: criarLogger('silent'),
    rastreador,
    agora: () => new Date(agora),
  });
  return { job, passos, rastreador };
}

const TODOS = [
  'aprovadores a',
  'pedir a ana 2026-12-23',
  'pedir a bia 2026-12-23',
  'aprovadores b',
  'pedir b ana 2026-12-23',
  'pedir b bia 2026-12-23',
  'ler a',
  'conferir a1',
  'conferir a2',
  'ler b',
  'conferir b1',
  'conferir b2',
];

describe('S5.6e · job aprovacoes.lembrar', () => {
  it('pede os resumos de todas as empresas e só depois confere os níveis', async () => {
    const { job, passos, rastreador } = montar();
    await job.executar();
    expect([job.nome, job.agenda]).toEqual(['aprovacoes.lembrar', '0 8 * * *']);
    expect(passos).toEqual(TODOS);
    expect(rastreador.erros).toEqual([]);
  });

  it.each([
    ['2026-12-24T02:59:59Z', '2026-12-23'],
    ['2026-12-24T03:00:00Z', '2026-12-24'],
  ])('o dia do pedido é o de Brasília: %s → %s', async (agora, dia) => {
    const { job, passos } = montar([], agora);
    await job.executar();
    expect(passos[1]).toBe(`pedir a ana ${dia}`);
  });

  it('falhas não impedem o resto: vão ao rastreador só com ids e, no fim, o job falha', async () => {
    const { job, passos, rastreador } = montar(['pedir a ana 2026-12-23', 'conferir a1']);
    await expect(job.executar()).rejects.toThrow('aprovacoes.lembrar: 2 falha(s)');
    expect(passos).toEqual(TODOS);
    expect(rastreador.erros.map(({ contexto }) => contexto)).toEqual([
      { job: 'aprovacoes.lembrar', organizacaoId: 'a', usuarioId: 'ana' },
      { job: 'aprovacoes.lembrar', organizacaoId: 'a', solicitacaoId: '1' },
    ]);
  });

  it('empresa que não pôde ser lida conta uma falha e a outra é conferida', async () => {
    const { job, passos } = montar(['ler a']);
    await expect(job.executar()).rejects.toThrow('1 falha(s)');
    expect(passos).toEqual(TODOS.filter((passo) => !passo.startsWith('conferir a')));
  });
});
