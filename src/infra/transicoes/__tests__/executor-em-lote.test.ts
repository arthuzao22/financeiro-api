// S4.5 · ExecutorDeTransicao.executarEmLote: cada alvo com as garantias de `executar`, em número fixo
// de comandos (ler, gravar, auditar, publicar).
import { describe, expect, it } from 'vitest';
import { capturarAppErrorAssincrono } from '../../../domain/estados/__tests__/capturar-app-error.js';
import {
  atorCom,
  COM_PENDENCIAS,
  maquinaExemplo,
  SEM_PENDENCIAS,
  type AcaoExemplo,
  type ContextoExemplo,
  type EstadoExemplo,
} from '../../../domain/estados/__tests__/maquina-de-exemplo.js';
import type { AppError } from '../../../shared/errors/index.js';
import { ExecutorDeTransicao } from '../executor-de-transicao.js';
import type { PedidoTransicaoEmLote } from '../pedido-transicao.js';
import { portasEmMemoria, tx } from './portas-em-memoria.js';

type Pedido = PedidoTransicaoEmLote<EstadoExemplo, AcaoExemplo, ContextoExemplo, 'exemplos'>;
type Opcoes = Parameters<typeof portasEmMemoria>[0];

const [UM, DOIS, TRES] = [
  '0193a1b2-0000-7000-8000-0000000000e1',
  '0193a1b2-0000-7000-8000-0000000000e2',
  '0193a1b2-0000-7000-8000-0000000000e3',
] as const;
const requisicao = { ip: '10.0.0.1', userAgent: 'vitest', requestId: 'req-1' };

function pedido(sobrescrever: Partial<Pedido> = {}): Pedido {
  return {
    maquina: maquinaExemplo,
    tabela: 'exemplos',
    alvos: [{ id: UM, versao: 3 }, { id: DOIS, versao: 7 }, { id: TRES }],
    acao: 'fechar',
    contexto: SEM_PENDENCIAS,
    ator: atorCom('titulos.editar', 'titulos.cancelar'),
    origem: 'painel',
    requisicao,
    ...sobrescrever,
  };
}

function cenario(opcoes: Partial<Opcoes> = {}): ReturnType<typeof portasEmMemoria> & {
  readonly executor: ExecutorDeTransicao<typeof tx, 'exemplos'>;
} {
  const linhas = { [DOIS]: { status: 'aberto', versao: 7 } };
  const portas = portasEmMemoria({ status: 'aberto', versao: 3, linhas, ...opcoes });
  const { repositorio, auditor, outbox } = portas;
  return {
    ...portas,
    executor: new ExecutorDeTransicao<typeof tx, 'exemplos'>(repositorio, auditor, outbox),
  };
}

/** A recusa do lote, provando que nada foi gravado, auditado nem publicado. */
async function recusaDe(c: ReturnType<typeof cenario>, p: Pedido): Promise<AppError> {
  const erro = await capturarAppErrorAssincrono(() => c.executor.executarEmLote(tx, p));
  expect([c.lotes, c.auditorias, c.eventos]).toEqual([[], [], []]);
  return erro;
}

describe('ExecutorDeTransicao.executarEmLote (portas em memória)', () => {
  it('três alvos: uma chamada de cada porta, na ordem e na mesma transação', async () => {
    const c = cenario();
    const resultado = await c.executor.executarEmLote(tx, pedido());

    expect(resultado).toEqual([
      { id: UM, de: 'aberto', para: 'fechado', versao: 4 },
      { id: DOIS, de: 'aberto', para: 'fechado', versao: 8 },
      { id: TRES, de: 'aberto', para: 'fechado', versao: 4 },
    ]);
    expect(c.chamadas).toEqual(['lerStatusEmLote', 'mudarStatusEmLote', 'auditarLote', 'publicarLote']);
    expect(c.transacoes.every((transacao) => transacao === tx)).toBe(true);
    expect(c.lotes).toEqual([
      {
        alvos: [
          { id: UM, de: 'aberto', para: 'fechado', versao: 3 },
          { id: DOIS, de: 'aberto', para: 'fechado', versao: 7 },
          { id: TRES, de: 'aberto', para: 'fechado', versao: 3 },
        ],
        campos: {},
      },
    ]);
  });

  it('RN-18: a auditoria e o evento de cada alvo são iguais aos de executar, um a um', async () => {
    const campos = { valor_baixado: '10.00', fechado_em: new Date('2026-12-12T10:00:00.000Z') };
    const comum = { acao: 'cancelar', justificativa: '  lançado em dobro  ', campos } as const;
    const lote = cenario();
    await lote.executor.executarEmLote(tx, pedido(comum));

    const auditorias: unknown[] = [];
    const eventos: unknown[] = [];
    for (const [id, versao] of [
      [UM, 3],
      [DOIS, 7],
      [TRES, 3],
    ] as const) {
      const um = cenario({ versao });
      await um.executor.executar(tx, { ...pedido(comum), alvo: { tabela: 'exemplos', id }, versao });
      auditorias.push(...um.auditorias);
      eventos.push(...um.eventos);
    }

    expect(lote.auditorias).toEqual(auditorias);
    expect(lote.eventos).toEqual(eventos);
    expect(lote.lotes[0]?.campos).toBe(campos);
  });

  it('lista vazia não chama porta nenhuma', async () => {
    const c = cenario();
    await expect(c.executor.executarEmLote(tx, pedido({ alvos: [] }))).resolves.toEqual([]);
    expect(c.chamadas).toEqual([]);
  });

  it('versão divergente em um alvo → 409 estado_alterado com a atual, sem gravar nenhum', async () => {
    const c = cenario({ linhas: { [DOIS]: { status: 'aberto', versao: 8 } } });
    const erro = await recusaDe(c, pedido());
    expect([erro.status, erro.codigo, erro.detalhes]).toEqual([409, 'estado_alterado', { versao: 8 }]);
  });

  it('um alvo em estado que não aceita a ação → 409 transicao_invalida, sem gravar nenhum', async () => {
    const c = cenario({ linhas: { [DOIS]: { status: 'fechado', versao: 7 } } });
    const erro = await recusaDe(c, pedido());
    expect([erro.status, erro.codigo]).toEqual([409, 'transicao_invalida']);
  });

  it('um alvo que não existe → 404, sem gravar nenhum', async () => {
    const erro = await recusaDe(cenario({ linhas: { [DOIS]: null } }), pedido());
    expect([erro.status, erro.codigo]).toEqual([404, 'nao_encontrado']);
  });

  it('corrida no UPDATE → 409 estado_alterado, sem auditoria nem evento', async () => {
    const c = cenario({ corridaNoUpdate: true });
    const erro = await recusaDe(c, pedido());
    expect([erro.status, erro.codigo]).toEqual([409, 'estado_alterado']);
    expect(c.chamadas).toEqual(['lerStatusEmLote', 'mudarStatusEmLote']);
  });

  it.each<[string, Partial<Pedido>, readonly [number, string]]>([
    ['RN-17: justificativa exigida e ausente', { acao: 'cancelar' }, [422, 'justificativa_obrigatoria']],
    ['guard que recusa', { contexto: COM_PENDENCIAS }, [422, 'exemplo_com_pendencias']],
    ['sem permissão no painel', { ator: atorCom() }, [403, 'sem_permissao']],
  ])('%s → recusa sem gravar', async (_caso, extra, esperado) => {
    const erro = await recusaDe(cenario(), pedido(extra));
    expect([erro.status, erro.codigo]).toEqual(esperado);
  });
});
