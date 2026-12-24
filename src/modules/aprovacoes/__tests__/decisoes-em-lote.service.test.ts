import { describe, expect, it } from 'vitest';
import { montarExecutorDeTransicao } from '../../../composicao/transicoes.js';
import type { StatusDaSolicitacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import type { ContextoBanco } from '../../../infra/db/contexto-banco.js';
import { VinculosDaEmpresaRepository } from '../../equipe/repositories/vinculos-da-empresa.repository.js';
import { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import { SolicitacaoDeAprovacaoMapper } from '../mappers/solicitacao-de-aprovacao.mapper.js';
import { DecisoesRepository } from '../repositories/decisoes.repository.js';
import { SolicitacoesRepository } from '../repositories/solicitacoes.repository.js';
import { TituloEmAprovacaoRepository } from '../repositories/titulo-em-aprovacao.repository.js';
import type { SituacaoTravada } from '../services/decisao-aceita.js';
import { DecisoesEmLoteService, TIMEOUT_DO_LOTE_MS } from '../services/decisoes-em-lote.service.js';
import { MoverOTitulo } from '../services/mover-o-titulo.js';
import { ProcessoDaDecisao } from '../services/processo-da-decisao.js';
import { SoASolicitacao } from '../services/so-a-solicitacao.js';
import { ABERTA_EM, excessoPedidoPor, montarMotorDeTeste, nivelDe } from './bancada-das-decisoes.js';

// S5.5d · avaliação do lote com motor e vínculos reais; as consultas do processo são falsas, em memória.

interface CenaDoItem {
  readonly versao?: number;
  readonly status?: StatusDaSolicitacao;
  readonly aprovador?: string;
  readonly criadorId?: string;
  readonly editores?: readonly string[];
  readonly jaAprovou?: boolean;
  /** Pedido de excesso, por estas pessoas. */
  readonly pediram?: readonly string[];
}

function tipoDoPedido(
  pediram: CenaDoItem['pediram'],
): Pick<SituacaoTravada['solicitacao'], 'motivo' | 'excesso'> {
  if (pediram === undefined) return { motivo: 'criacao', excesso: null };
  return { motivo: 'excesso_na_baixa', excesso: excessoPedidoPor(...pediram) };
}

function situacaoDe(id: string, cena: CenaDoItem): SituacaoTravada {
  const { versao = 1, status = 'pendente', aprovador = 'ana', criadorId = 'caio', editores = [] } = cena;
  const tituloId = `titulo de ${id}`;
  const niveis = [nivelDe(1, 2, [aprovador, 'davi'])];
  return {
    solicitacao: {
      id,
      versao,
      tituloId,
      status,
      abertaEm: ABERTA_EM,
      alcada: { regra: { id: 'regra', nome: 'Marketing' }, niveis, nivelAtual: 1 },
      ...tipoDoPedido(cena.pediram),
    },
    titulo: { id: tituloId, versao: 1, criadorId, editoresSensiveisIds: editores },
    decisoes: cena.jaAprovou === true ? [{ nivel: 1, usuarioId: 'ana', decisao: 'aprovar' }] : [],
  };
}

function processoDe(cenas: Readonly<Record<string, CenaDoItem>>, passos: string[]): ProcessoDaDecisao {
  const anotar = async (passo: string): Promise<void> => Promise.resolve(void passos.push(passo));
  const motor = montarMotorDeTeste();
  const executor = montarExecutorDeTransicao();
  const processo = new ProcessoDaDecisao({
    solicitacoes: new SolicitacoesRepository(),
    decisoes: new DecisoesRepository(),
    titulos: new TituloEmAprovacaoRepository(),
    motor,
    executor,
    mapper: new SolicitacaoDeAprovacaoMapper(motor),
    efeitos: { titulo: new MoverOTitulo(executor, () => ABERTA_EM), excesso: new SoASolicitacao() },
  });
  processo.travar = async (_tx, { ids }) => anotar(`trava ${ids.join(' ')}`);
  processo.ler = async () => {
    await anotar('lê');
    return new Map(Object.entries(cenas).map(([id, cena]) => [id, situacaoDe(id, cena)] as const));
  };
  processo.gravar = async (_tx, _autoria, { situacao }) => anotar(`grava ${situacao.solicitacao.id}`);
  processo.conferirCoerencia = async () => anotar('coerência');
  processo.responder = async (_tx, { ids }) => {
    await anotar(`responde ${ids.join(' ')}`);
    return [];
  };
  return processo;
}

interface Montado {
  readonly aprovar: (...ids: string[]) => Promise<unknown>;
  readonly passos: readonly string[];
  readonly contextos: readonly unknown[];
}

function montar(cenas: Readonly<Record<string, CenaDoItem>>, ativo = true): Montado {
  const passos: string[] = [];
  const contextos: unknown[] = [];
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comContexto = async (contexto: ContextoBanco, operacao, opcoes) => {
    contextos.push([contexto, opcoes]);
    return operacao(txInerte());
  };
  const repositorio = new VinculosDaEmpresaRepository();
  repositorio.travar = async () => Promise.resolve(void passos.push('trava vínculo'));
  repositorio.obter = async () =>
    Promise.resolve({
      usuarioId: 'ana',
      nome: 'Ana',
      papel: 'aprovador',
      ativo,
      suspenso: false,
      permissoesExtra: [],
      permissoesNegadas: [],
    });
  const vinculos = new VinculosDaEmpresaService(repositorio);
  const service = new DecisoesEmLoteService({ banco, processo: processoDe(cenas, passos), vinculos });
  const ator = Ator.doVinculo(
    { usuarioId: 'ana', organizacaoId: 'empresa', papel: 'aprovador' },
    ModulosAtivos.daAssinatura(['aprovacoes']),
  );
  const aprovar = async (...ids: string[]): Promise<unknown> =>
    service.aprovar({
      ator,
      entrada: { itens: ids.map((id) => ({ id, versao: 1 })) },
      origem: { ip: null, userAgent: null, requestId: 'req' },
    });
  return { aprovar, passos, contextos };
}

describe('DecisoesEmLoteService.aprovar', () => {
  it('trava tudo, avalia tudo, grava na ordem do corpo e confere a coerência uma vez no fim', async () => {
    const { aprovar, passos, contextos } = montar({ a: {}, b: { pediram: ['bia'] }, c: {} });
    await aprovar('c', 'a', 'b');
    expect(passos).toEqual([
      'trava c a b',
      'lê',
      'trava vínculo',
      'grava c',
      'grava a',
      'grava b',
      'coerência',
      'responde c a b',
    ]);
    expect(contextos).toEqual([
      [{ organizacaoId: 'empresa', usuarioId: 'ana', sistema: false }, { timeoutMs: TIMEOUT_DO_LOTE_MS }],
    ]);
  });

  it('recusa com todos os recusados, na ordem do corpo, sem gravar nenhum', async () => {
    const { aprovar, passos } = montar({
      boa: {},
      velha: { versao: 3 },
      encerrada: { status: 'substituida' },
      criadora: { criadorId: 'ana' },
      editora: { editores: ['ana', 'bia'] },
      solicitante: { pediram: ['ana', 'bia'] },
      fora: { aprovador: 'bia' },
      decidiu: { jaAprovou: true },
    });
    const recusaveis = ['velha', 'sumida', 'encerrada', 'criadora', 'editora', 'solicitante', 'decidiu'];
    const pedido = aprovar('fora', 'boa', ...recusaveis);
    await expect(pedido).rejects.toMatchObject({
      status: 422,
      codigo: 'lote_recusado',
      detalhes: {
        recusados: [
          { id: 'fora', codigo: 'aprovador_fora_do_nivel' },
          { id: 'velha', codigo: 'estado_alterado', versao: 3 },
          { id: 'sumida', codigo: 'nao_encontrado' },
          { id: 'encerrada', codigo: 'transicao_invalida' },
          { id: 'criadora', codigo: 'aprovador_e_criador' },
          { id: 'editora', codigo: 'aprovador_e_editor' },
          { id: 'solicitante', codigo: 'aprovador_e_solicitante' },
          { id: 'decidiu', codigo: 'aprovador_ja_decidiu' },
        ],
      },
    });
    expect(passos).toEqual([expect.stringMatching(/^trava fora/), 'lê', 'trava vínculo']);
  });

  it('um item só, velho: o mesmo 422, não 409', async () => {
    await expect(montar({ a: { versao: 2 } }).aprovar('a')).rejects.toMatchObject({
      status: 422,
      codigo: 'lote_recusado',
      detalhes: { recusados: [{ id: 'a', codigo: 'estado_alterado', versao: 2 }] },
    });
  });

  it('sem a permissão agora: um 403 só, mesmo com itens recusáveis', async () => {
    const { aprovar, passos } = montar({ a: { versao: 2 } }, false);
    await expect(aprovar('a', 'sumida')).rejects.toMatchObject({
      status: 403,
      codigo: 'sem_permissao',
      detalhes: { permissao: 'titulos.aprovar' },
    });
    expect(passos).not.toContain('coerência');
  });
});
