// S6.4e3 · abrir, devolver ou substituir o pedido de excesso (D74 c, D76 b, D77 a, c), com os repositórios
// falsos.
import { describe, expect, it } from 'vitest';
import type { DadosDoNivel } from '../../../domain/aprovacoes/nivel.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Auditor } from '../../../infra/auditoria/auditor.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { OutboxPublisher } from '../../../infra/outbox/outbox-publisher.js';
import { EstadoRepository } from '../../../infra/transicoes/estado.repository.js';
import { ExecutorDeTransicao } from '../../../infra/transicoes/executor-de-transicao.js';
import { TABELAS_COM_ESTADO } from '../../../infra/transicoes/tabelas-com-estado.js';
import type { NovoPedidoDeExcesso } from '../repositories/pedidos-de-excesso.repository.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';
import {
  AberturaDeExcessoService,
  type PedidoAberto,
  type SolicitacaoLida,
} from '../services/abertura-de-excesso.service.js';
import type { ConsultaDoExcesso } from '../services/alcada.service.js';
import type { SolicitacaoAberta } from '../services/registro-da-abertura.js';

const centavos = (valor: bigint): Dinheiro => Dinheiro.deCentavos(valor);
const nivel = (...usuarioIds: string[]): DadosDoNivel => ({
  ordem: 1,
  aprovacoesMinimas: 1,
  usuarioIds,
  papel: null,
});
const REGRA: RegraGravada = {
  id: 'gestor',
  nome: 'Gestor',
  prioridade: 0,
  ativo: true,
  tipoTitulo: 'pagar',
  valorMinimo: centavos(500_000n),
  valorMaximo: null,
  categoriaIds: [],
  centroDeCustoIds: [],
  niveis: [nivel('bia')],
  versao: 1,
};
const RETRATO = {
  regra: { id: 'antiga', nome: 'Antiga' },
  niveis: [nivel('davi')],
  retrato: '{"id":"antiga"}',
};
const VALORES = { previsto: Dinheiro.zero(), limite: centavos(379_999n), teto: centavos(1_500_000n) };
const ator = Ator.doVinculo(
  { usuarioId: 'caio', organizacaoId: 'empresa', papel: 'financeiro' },
  ModulosAtivos.semAssinatura(),
);
const requisicao = { ip: null, userAgent: null, requestId: 'req' };

interface Cena {
  readonly regra?: RegraGravada | null;
  readonly aprovado?: boolean;
  readonly semAprovacaoAnterior?: boolean;
  /** O pedido pendente da parcela: teto e pessoas do nível, na regra do gestor. */
  readonly pendente?: { readonly teto: bigint; readonly quem: string };
}

interface Montada {
  readonly pedir: () => Promise<PedidoAberto>;
  readonly passos: readonly string[];
  readonly gravados: readonly NovoPedidoDeExcesso[];
  readonly abertas: readonly SolicitacaoAberta[];
  readonly consultas: readonly ConsultaDoExcesso[];
}

const lida = (id: string, teto: Dinheiro, niveis: readonly DadosDoNivel[]): SolicitacaoLida => ({
  id,
  versao: 1,
  tituloId: 'titulo',
  status: 'pendente',
  motivo: 'excesso_na_baixa',
  abertaEm: new Date('2026-12-24T18:00:00Z'),
  alcada: { regra: { id: 'gestor', nome: 'Gestor' }, niveis, nivelAtual: 1 },
  excesso: {
    ...VALORES,
    teto,
    parcela: { id: 'p2', numero: 2, vencimento: '2026-12-01', valor: centavos(10_000n) },
    solicitantesIds: ['ana'],
    tetoDerrubadoEm: null,
  },
});

type Anotar = <T>(passo: string, valor: T) => Promise<T>;

/** O executor real sobre o pedido `atual`, na versão 4. */
function executorDe(anotar: Anotar): ExecutorDeTransicao {
  const estados = new EstadoRepository(TABELAS_COM_ESTADO);
  estados.lerStatus = async () =>
    Promise.resolve({ status: 'pendente', organizacaoId: 'empresa', versao: 4 });
  estados.mudarStatus = async (_tx, { id }, { para }) => anotar(`${id} → ${para}`, undefined);
  const auditor = new Auditor();
  auditor.registrar = async (_tx, { acao }) => anotar(acao, undefined);
  const outbox = new OutboxPublisher();
  outbox.publicar = async (_tx, { tipo }) => anotar(tipo, undefined);
  return new ExecutorDeTransicao(estados, auditor, outbox);
}

function montar({ regra = REGRA, aprovado = false, semAprovacaoAnterior, pendente }: Cena = {}): Montada {
  const passos: string[] = [];
  const gravados: NovoPedidoDeExcesso[] = [];
  const abertas: SolicitacaoAberta[] = [];
  const consultas: ConsultaDoExcesso[] = [];
  const anotar = async <T>(passo: string, valor: T): Promise<T> => {
    passos.push(passo);
    return Promise.resolve(valor);
  };
  const service = new AberturaDeExcessoService({
    alcada: {
      regraDoExcesso: async (_tx, consulta) => {
        consultas.push(consulta);
        return anotar('trava regras', regra);
      },
    },
    pedidos: {
      tetosVigentes: async () => Promise.resolve(new Map([['p1', centavos(2_000_000n)]])),
      tetosPendentes: async () =>
        Promise.resolve(
          new Map([
            ['p1', centavos(3_000_000n)],
            ['p2', centavos(9_000_000n)],
          ]),
        ),
      travarPendente: async () =>
        anotar('trava pendente', pendente === undefined ? null : { id: 'atual', versao: 4 }),
      alcadaDaUltimaAprovacao: async () =>
        anotar('lê aprovação', semAprovacaoAnterior === true ? null : RETRATO),
      quemPediu: async () => anotar('quem pediu', ['ana']),
      inserir: async (_tx, novo) => {
        gravados.push(novo);
        return anotar('insere', 3);
      },
    },
    solicitacoes: {
      ler: async (_tx, { ids: [id = ''] }) =>
        Promise.resolve([
          id === 'atual'
            ? lida(id, centavos(pendente?.teto ?? 0n), [nivel(pendente?.quem ?? '')])
            : lida(id, VALORES.teto, REGRA.niveis),
        ]),
      conferirCoerencia: async () => anotar('confere', undefined),
    },
    executor: executorDe(anotar),
    abertura: {
      registrar: async (_tx, aberta) => {
        abertas.push(aberta);
        return anotar('registra', undefined);
      },
    },
  });
  const pedir = async (): Promise<PedidoAberto> => {
    const tx = txInerte();
    const preparado = await service.preparar(tx, {
      organizacaoId: 'empresa',
      tituloId: 'titulo',
      parcelaId: 'p2',
      titulo: { tipo: 'pagar', valorTotal: centavos(120_000n), rateio: [] },
      aprovado,
      valores: VALORES,
      outras: [{ parcelaId: 'p1', pagos: centavos(1_000_000n) }],
    });
    passos.push('vínculo');
    return service.abrirOuDevolver(tx, preparado, { ator, requisicao });
  };
  return { pedir, passos, gravados, abertas, consultas };
}

const TRAVAS = ['trava regras', 'trava pendente', 'vínculo'];
const ABRE = ['quem pediu', 'insere', 'registra', 'confere'];
const SUBSTITUI = ['atual → substituida', 'aprovacao.substituir', 'aprovacao.status_alterado'];

describe('AberturaDeExcessoService', () => {
  it('abre com quem pede no fim da lista, audita e publica; trava antes do vínculo', async () => {
    const { pedir, passos, gravados, abertas } = montar();
    const { nova, solicitacao } = await pedir();
    expect([nova, solicitacao.id]).toEqual([true, gravados[0]?.id]);
    expect(passos).toEqual([...TRAVAS, ...ABRE]);
    expect(gravados[0]).toMatchObject({ solicitantes: ['ana', 'caio'], valores: VALORES, parcelaId: 'p2' });
    expect(gravados[0]?.alcada.retrato).toContain('"id":"gestor"');
    expect(abertas[0]).toMatchObject({
      numero: 3,
      motivo: 'excesso_na_baixa',
      regra: { id: 'gestor', nome: 'Gestor' },
      detalhes: {
        parcelaId: 'p2',
        previsto: '0.00',
        limite: '3799.99',
        teto: '15000.00',
        excesso: '11200.01',
      },
    });
  });

  it('D77 a: o total leva o maior valor da outra parcela e só o teto novo da própria', async () => {
    const { pedir, consultas } = montar();
    await pedir();
    expect(consultas.map(({ total, aprovado }) => [total.centavos, aprovado])).toEqual([[4_620_000n, false]]);
  });

  it('mesmo teto e mesma alçada: devolve o atual, sem gravar', async () => {
    const { pedir, passos } = montar({ pendente: { teto: 1_500_000n, quem: 'bia' } });
    expect(await pedir()).toMatchObject({ nova: false, solicitacao: { id: 'atual' } });
    expect(passos).toEqual(TRAVAS);
  });

  it.each([
    ['teto um centavo diferente', { teto: 1_499_999n, quem: 'bia' }],
    ['nível corrigido na mesma regra', { teto: 1_500_000n, quem: 'davi' }],
  ])('%s: substitui o pendente e abre outro', async (_nome, pendente) => {
    const { pedir, passos } = montar({ pendente });
    expect(await pedir()).toMatchObject({ nova: true });
    expect(passos).toEqual([...TRAVAS, ...SUBSTITUI, ...ABRE]);
  });

  it('D77 c: aprovado sem regra que valha → a cópia exata da aprovação do título', async () => {
    const { pedir, gravados } = montar({ regra: null, aprovado: true });
    await pedir();
    expect(gravados[0]?.alcada).toEqual(RETRATO);
  });

  it.each<[string, Cena]>([
    ['não aprovado', { regra: null }],
    ['aprovado sem aprovação gravada', { regra: null, aprovado: true, semAprovacaoAnterior: true }],
  ])('sem ninguém para decidir, falha fechada: %s', async (_nome, cena) => {
    const { pedir, gravados } = montar(cena);
    await expect(pedir()).rejects.toThrow('sem regra nem aprovação anterior');
    expect(gravados).toEqual([]);
  });
});
