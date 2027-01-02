import { describe, expect, expectTypeOf, it } from 'vitest';
import { capturarAppErrorAssincrono } from '../../../domain/estados/__tests__/capturar-app-error.js';
import {
  atorCom,
  COM_PENDENCIAS,
  maquinaExemplo,
  SEM_PENDENCIAS,
  SISTEMA,
  type AcaoExemplo,
  type ContextoExemplo,
  type EstadoExemplo,
} from '../../../domain/estados/__tests__/maquina-de-exemplo.js';
import { ErroConflito, ErroRegra, ErroTransicao } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import { ExecutorDeTransicao } from '../executor-de-transicao.js';
import type { ExecutorSemAuditoria } from '../executor-sem-auditoria.js';
import type { PedidoTransicao } from '../pedido-transicao.js';
import { TABELAS_COM_ESTADO, type TabelaComEstado } from '../tabelas-com-estado.js';
import { ALVO, EXEMPLO_ID, ORGANIZACAO_ID, portasEmMemoria, tx } from './portas-em-memoria.js';

type Pedido = PedidoTransicao<EstadoExemplo, AcaoExemplo, ContextoExemplo, 'exemplos'>;

const gestor = atorCom('titulos.editar', 'titulos.cancelar');
const requisicao: OrigemRequisicao = { ip: '10.0.0.1', userAgent: 'vitest', requestId: 'req-1' };
const JUSTIFICATIVA = 'lançamento em duplicidade';

function pedido(sobrescrever: Partial<Pedido> = {}): Pedido {
  return {
    maquina: maquinaExemplo,
    alvo: ALVO,
    acao: 'fechar',
    contexto: SEM_PENDENCIAS,
    ator: gestor,
    origem: 'painel',
    requisicao,
    ...sobrescrever,
  };
}

/** Monta o pedido sem a chave quando o texto é `undefined` (exactOptionalPropertyTypes). */
function comJustificativa(texto: string | undefined): Partial<Pedido> {
  return texto === undefined ? {} : { justificativa: texto };
}

function cenario(
  status = 'aberto',
  versao = 3,
  corridaNoUpdate = false,
): ReturnType<typeof portasEmMemoria> & { readonly executor: ExecutorDeTransicao<typeof tx, 'exemplos'> } {
  const portas = portasEmMemoria({ status, versao, corridaNoUpdate });
  const executor = new ExecutorDeTransicao<typeof tx, 'exemplos'>(
    portas.repositorio,
    portas.auditor,
    portas.outbox,
  );
  return { ...portas, executor };
}

describe('ExecutorDeTransicao (portas em memória)', () => {
  it('caminho feliz: grava, audita e publica com a forma exata e devolve a versão nova', async () => {
    const c = cenario('aberto', 3);
    const resultado = await c.executor.executar(tx, pedido({ versao: 3 }));

    expect(resultado).toEqual({ de: 'aberto', para: 'fechado', versao: 4 });
    expect(c.mudancas).toEqual([{ de: 'aberto', para: 'fechado', versao: 3, campos: {} }]);
    expect(c.auditorias).toEqual([
      {
        organizacaoId: ORGANIZACAO_ID,
        usuarioId: 'usuario-1',
        acao: 'exemplo.fechar',
        entidadeTipo: 'exemplo',
        entidadeId: EXEMPLO_ID,
        antes: { status: 'aberto', versao: 3 },
        depois: { status: 'fechado', versao: 4, origem: 'painel' },
        origem: requisicao,
      },
    ]);
    expect(c.eventos).toEqual([
      {
        organizacaoId: ORGANIZACAO_ID,
        tipo: 'exemplo.status_alterado',
        agregadoTipo: 'exemplo',
        agregadoId: EXEMPLO_ID,
        payload: { acao: 'fechar', de: 'aberto', para: 'fechado' },
      },
    ]);
  });

  it('ordem: ler → gravar → auditar → publicar, tudo na mesma transação', async () => {
    const c = cenario();
    await c.executor.executar(tx, pedido());
    expect(c.chamadas).toEqual(['lerStatus', 'mudarStatus', 'auditar', 'publicar']);
    expect(c.transacoes.every((transacao) => transacao === tx)).toBe(true);
  });

  it('sem versão no pedido não confere a trava do cliente (usa a versão lida)', async () => {
    const c = cenario('aberto', 7);
    const resultado = await c.executor.executar(tx, pedido());
    expect(resultado.versao).toBe(8);
    expect(c.mudancas).toEqual([{ de: 'aberto', para: 'fechado', versao: 7, campos: {} }]);
  });

  it('worker (origem sistema, sem requisição): usuarioId e origem nulos na auditoria', async () => {
    const c = cenario();
    const doWorker: Pedido = {
      maquina: maquinaExemplo,
      alvo: ALVO,
      acao: 'fechar',
      contexto: SEM_PENDENCIAS,
      ator: SISTEMA,
      origem: 'sistema',
    };
    await c.executor.executar(tx, doWorker);
    expect(c.auditorias[0]?.usuarioId).toBeNull();
    expect(c.auditorias[0]?.origem).toBeNull();
    expect(c.auditorias[0]?.depois).toEqual({ status: 'fechado', versao: 4, origem: 'sistema' });
  });

  it('versão divergente → 409 estado_alterado sem gravar, auditar nem publicar', async () => {
    const c = cenario('aberto', 4);
    const erro = await capturarAppErrorAssincrono(() => c.executor.executar(tx, pedido({ versao: 3 })));
    expect(erro).toBeInstanceOf(ErroConflito);
    expect(erro.status).toBe(409);
    expect(erro.codigo).toBe('estado_alterado');
    expect(erro.detalhes).toEqual({ versao: 4 });
    expect(c.chamadas).toEqual(['lerStatus']);
  });

  it('corrida no UPDATE (mudarStatus lança estado_alterado) → 409 sem auditoria nem evento', async () => {
    const c = cenario('aberto', 3, true);
    const erro = await capturarAppErrorAssincrono(() => c.executor.executar(tx, pedido({ versao: 3 })));
    expect(erro.status).toBe(409);
    expect(erro.codigo).toBe('estado_alterado');
    expect(c.chamadas).toEqual(['lerStatus', 'mudarStatus']);
    expect(c.auditorias).toEqual([]);
    expect(c.eventos).toEqual([]);
  });

  it('transição inválida → 409 transicao_invalida sem gravar', async () => {
    const c = cenario('fechado');
    const erro = await capturarAppErrorAssincrono(() => c.executor.executar(tx, pedido()));
    expect(erro).toBeInstanceOf(ErroTransicao);
    expect(erro.detalhes).toEqual({ maquina: 'exemplo', acao: 'fechar', de: 'fechado' });
    expect(c.chamadas).toEqual(['lerStatus']);
  });

  it('status desconhecido na linha → 400 estado_desconhecido sem gravar', async () => {
    const c = cenario('excluido');
    const erro = await capturarAppErrorAssincrono(() => c.executor.executar(tx, pedido()));
    expect(erro.status).toBe(400);
    expect(erro.codigo).toBe('estado_desconhecido');
    expect(c.chamadas).toEqual(['lerStatus']);
  });

  it('guard que recusa → 422 com o código do guard sem gravar', async () => {
    const c = cenario();
    const erro = await capturarAppErrorAssincrono(() =>
      c.executor.executar(tx, pedido({ contexto: COM_PENDENCIAS })),
    );
    expect(erro).toBeInstanceOf(ErroRegra);
    expect(erro.codigo).toBe('exemplo_com_pendencias');
    expect(c.chamadas).toEqual(['lerStatus']);
  });

  it('sem permissão no painel → 403 sem_permissao sem gravar', async () => {
    const c = cenario();
    const erro = await capturarAppErrorAssincrono(() => c.executor.executar(tx, pedido({ ator: atorCom() })));
    expect(erro.status).toBe(403);
    expect(erro.codigo).toBe('sem_permissao');
    expect(c.chamadas).toEqual(['lerStatus']);
  });

  it.each([
    ['ausente', undefined],
    ['vazia', ''],
    ['só espaços', '            '],
    ['com 9 caracteres', 'a'.repeat(9)],
  ])(
    'RN-17/D20: justificativa exigida %s → 422 justificativa_obrigatoria sem gravar',
    async (_caso, texto) => {
      const c = cenario();
      const erro = await capturarAppErrorAssincrono(() =>
        c.executor.executar(tx, pedido({ acao: 'cancelar', ...comJustificativa(texto) })),
      );
      expect(erro).toBeInstanceOf(ErroRegra);
      expect(erro.status).toBe(422);
      expect(erro.codigo).toBe('justificativa_obrigatoria');
      expect(c.chamadas).toEqual(['lerStatus']);
    },
  );

  it('RN-17/RN-18: justificativa exigida vai aparada para depois.justificativa', async () => {
    const c = cenario('aberto', 3);
    await c.executor.executar(tx, pedido({ acao: 'cancelar', justificativa: `  ${JUSTIFICATIVA}  ` }));
    expect(c.auditorias[0]?.acao).toBe('exemplo.cancelar');
    expect(c.auditorias[0]?.depois).toEqual({
      status: 'cancelado',
      versao: 4,
      origem: 'painel',
      justificativa: JUSTIFICATIVA,
    });
    expect(c.eventos[0]?.payload).toEqual({ acao: 'cancelar', de: 'aberto', para: 'cancelado' });
  });

  it.each([
    ['ausente', undefined],
    ['vazia', ''],
    ['só espaços', '   '],
  ])('justificativa opcional %s fica fora do depois', async (_caso, texto) => {
    const c = cenario();
    await c.executor.executar(tx, pedido({ ...comJustificativa(texto) }));
    expect(c.auditorias[0]?.depois).toEqual({ status: 'fechado', versao: 4, origem: 'painel' });
    expect(c.auditorias[0]?.depois).not.toHaveProperty('justificativa');
  });

  it('justificativa opcional com texto vai aparada (sem mínimo de tamanho)', async () => {
    const c = cenario();
    await c.executor.executar(tx, pedido({ justificativa: '  ok  ' }));
    expect(c.auditorias[0]?.depois).toEqual({
      status: 'fechado',
      versao: 4,
      origem: 'painel',
      justificativa: 'ok',
    });
  });

  it('depois.origem registra integracao quando a ação vem do provedor', async () => {
    const c = cenario('fechado', 5);
    await c.executor.executar(tx, pedido({ acao: 'reabrir', origem: 'integracao' }));
    expect(c.auditorias[0]?.depois).toEqual({ status: 'aberto', versao: 6, origem: 'integracao' });
  });

  it('campos do pedido vão ao mudarStatus e ao depois (Date em ISO); antes fica só status e versão', async () => {
    const c = cenario('aberto', 3);
    const fechadoEm = new Date('2026-12-12T10:00:00.000Z');
    const campos = { valor_baixado: '150.25', fechado_em: fechadoEm, observado: true, nota: null };
    const resultado = await c.executor.executar(tx, pedido({ campos, justificativa: '  conferido  ' }));

    expect(resultado).toEqual({ de: 'aberto', para: 'fechado', versao: 4 });
    expect(c.mudancas).toEqual([{ de: 'aberto', para: 'fechado', versao: 3, campos }]);
    expect(c.mudancas[0]?.campos.fechado_em).toBe(fechadoEm);
    expect(c.auditorias[0]?.antes).toEqual({ status: 'aberto', versao: 3 });
    expect(c.auditorias[0]?.depois).toEqual({
      status: 'fechado',
      versao: 4,
      origem: 'painel',
      justificativa: 'conferido',
      valor_baixado: '150.25',
      fechado_em: '2026-12-12T10:00:00.000Z',
      observado: true,
      nota: null,
    });
    expect(c.eventos[0]?.payload).toEqual({ acao: 'fechar', de: 'aberto', para: 'fechado' });
  });

  it('o contexto da auditoria soma ao registro, sem gravar nem trocar status e versão', async () => {
    const c = cenario('aberto', 3);
    const auditoria = { antes: { nota: 'velha', versao: 99 }, depois: { datas: ['x'], status: 'falso' } };
    await c.executor.executar(tx, pedido({ auditoria }));
    expect(c.auditorias[0]?.antes).toEqual({ status: 'aberto', versao: 3, nota: 'velha' });
    const depois = { status: 'fechado', versao: 4, origem: 'painel', datas: ['x'] };
    expect(c.auditorias[0]?.depois).toEqual(depois);
    expect(c.mudancas[0]?.campos).toEqual({});
  });
});

describe('TABELAS_COM_ESTADO', () => {
  it('registra títulos, parcelas (P11), solicitações (P12), importações (P14) e recorrências (P15), cada uma com a sua lista fechada de colunas', () => {
    expect(TABELAS_COM_ESTADO).toEqual({
      titulos: { colunas: ['aprovado_em', 'cancelado_motivo'] },
      parcelas: { colunas: ['valor_baixado'] },
      solicitacoes_aprovacao: { colunas: ['nivel_atual'] },
      importacoes_extrato: {
        colunas: [
          'falha_codigo',
          'falha_erros',
          'conta_situacao',
          'contas_do_arquivo',
          'saldo_informado',
          'data_saldo_informado',
          'avisos',
          'novas',
          'ja_importadas',
          'possiveis_duplicadas',
          'ignoradas',
          'pendentes',
          'confirmada_por',
          'conta_divergente_aceita',
          'justificativa_duplicadas',
          'desfeita_por',
          'justificativa_desfazer',
        ],
      },
      conciliacoes: { colunas: ['desfeita_por', 'justificativa_desfazer'] },
      recorrencias: {
        colunas: [
          'proxima_data',
          'ocorrencias_geradas',
          'bloqueio_codigo',
          'duplicidade_confirmada_por',
          'duplicidade_justificativa',
        ],
      },
    });
    expectTypeOf<TabelaComEstado>().toEqualTypeOf<
      | 'titulos'
      | 'parcelas'
      | 'solicitacoes_aprovacao'
      | 'importacoes_extrato'
      | 'conciliacoes'
      | 'recorrencias'
    >();
  });
});

describe('ExecutorSemAuditoria', () => {
  it('não passa por ExecutorDeTransicao, nem o contrário: trocar um pelo outro não compila', () => {
    expectTypeOf<ExecutorSemAuditoria>().not.toExtend<ExecutorDeTransicao>();
    expectTypeOf<ExecutorDeTransicao>().not.toExtend<ExecutorSemAuditoria>();
  });
});
