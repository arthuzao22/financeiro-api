import { describe, expect, it } from 'vitest';
import type { DadosDoNivel } from '../../../domain/aprovacoes/nivel.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import { VinculosDaEmpresaRepository } from '../../equipe/repositories/vinculos-da-empresa.repository.js';
import { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import { HistoricoDeAprovacaoMapper } from '../mappers/historico-de-aprovacao.mapper.js';
import { SolicitacaoDeAprovacaoMapper } from '../mappers/solicitacao-de-aprovacao.mapper.js';
import { SolicitacaoDoHistoricoSchema } from '../openapi/historico-de-aprovacao.respostas.js';
import {
  CentralDeAprovacoesRepository,
  type ConsultaDePendentes,
  type PendenteLida,
  type SolicitacaoDoHistorico,
} from '../repositories/central-de-aprovacoes.repository.js';
import type { SolicitacaoLida } from '../repositories/solicitacoes.repository.js';
import { TituloEmAprovacaoRepository } from '../repositories/titulo-em-aprovacao.repository.js';
import { CentralDeAprovacoesService } from '../services/central-de-aprovacoes.service.js';
import {
  ABERTA_EM,
  EXCESSO_NO_PAINEL,
  excessoPedidoPor,
  montarMotorDeTeste,
  nivelDe,
} from './bancada-das-decisoes.js';

const id = (final: number): string => `019b0000-0000-7000-8000-${String(final).padStart(12, '0')}`;
const [ANA, BIA, CAIO, TITULO, REGRA] = [id(901), id(902), id(903), id(904), id(905)];
const NIVEIS: readonly DadosDoNivel[] = [nivelDe(1, 1, [ANA, BIA])];

const ana = (modulos: readonly string[] = ['aprovacoes']): Ator =>
  Ator.doVinculo(
    { usuarioId: ANA, organizacaoId: 'empresa', papel: 'aprovador' },
    ModulosAtivos.daAssinatura([...modulos]),
  );

const solicitacao = (final: number, dados: Partial<SolicitacaoLida> = {}): SolicitacaoLida => ({
  id: id(final),
  versao: 1,
  tituloId: TITULO,
  status: 'pendente',
  motivo: 'criacao',
  abertaEm: ABERTA_EM,
  alcada: { regra: { id: REGRA, nome: 'Marketing' }, niveis: NIVEIS, nivelAtual: 1 },
  excesso: null,
  ...dados,
});

const pendente = (final: number): PendenteLida => ({
  solicitacao: solicitacao(final),
  decisoes: [],
  titulo: { criadorId: CAIO, editoresSensiveisIds: [] },
  resumo: {
    id: TITULO,
    descricao: 'Campanha',
    status: 'aguardando_aprovacao',
    pessoa: { id: id(906), nome: 'Fornecedor' },
    valorTotal: Dinheiro.deTexto('9000.00'),
    primeiroVencimento: '2027-03-10',
  },
  posicao: { abertaEm: `2026-12-20T12:00:00.00000${String(final)}Z`, id: id(final) },
});

interface Cena {
  readonly pendentes?: readonly PendenteLida[];
  readonly historico?: readonly SolicitacaoDoHistorico[];
  readonly tituloExiste?: boolean;
}

interface Montagem {
  readonly service: CentralDeAprovacoesService;
  readonly consultas: ConsultaDePendentes[];
}

function vinculosDe(): VinculosDaEmpresaService {
  const vinculos = new VinculosDaEmpresaRepository();
  const situacao = { ativo: true, suspenso: false } as const;
  const base = { ...situacao, papel: 'aprovador', permissoesExtra: [], permissoesNegadas: [] } as const;
  vinculos.listar = async () =>
    Promise.resolve([
      { ...base, usuarioId: ANA, nome: 'Ana' },
      { ...base, usuarioId: BIA, nome: null, ativo: false },
    ]);
  return new VinculosDaEmpresaService(vinculos);
}

function montar({ pendentes = [], historico = [], tituloExiste = true }: Cena): Montagem {
  const consultas: ConsultaDePendentes[] = [];
  const central = new CentralDeAprovacoesRepository();
  central.pendentes = async (_tx, consulta) => {
    consultas.push(consulta);
    return Promise.resolve(pendentes.slice(0, consulta.quantos));
  };
  central.historico = async () => Promise.resolve([...historico]);
  const titulos = new TituloEmAprovacaoRepository();
  const titulo = { id: TITULO, versao: 1, criadorId: CAIO, editoresSensiveisIds: [] };
  titulos.buscar = async () => Promise.resolve(tituloExiste ? titulo : null);
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comTenant = async (_ator, operacao) => operacao(txInerte());
  const motor = montarMotorDeTeste();
  const service = new CentralDeAprovacoesService({
    banco,
    central,
    titulos,
    vinculos: vinculosDe(),
    mapper: new SolicitacaoDeAprovacaoMapper(motor),
    historico: new HistoricoDeAprovacaoMapper(motor),
  });
  return { service, consultas };
}

describe('CentralDeAprovacoesService.listarPendentes', () => {
  it('pede um a mais e devolve o cursor da última da página, com os microssegundos', async () => {
    const { service, consultas } = montar({ pendentes: [pendente(1), pendente(2), pendente(3)] });
    const primeira = await service.listarPendentes(ana(), { limite: 2, pessoaId: CAIO });
    expect(primeira.itens.map((item) => item.id)).toEqual([id(1), id(2)]);
    expect(primeira.itens[0]?.acoesPermitidas).toEqual(['aprovar', 'rejeitar']);

    await service.listarPendentes(ana(), { limite: 2, cursor: primeira.proximoCursor ?? '' });
    expect(consultas).toMatchObject([
      {
        organizacaoId: 'empresa',
        quantos: 3,
        apos: null,
        filtros: { pessoaId: CAIO },
        leitor: { usuarioId: ANA, papel: 'aprovador' },
      },
      { filtros: {}, apos: { abertaEm: '2026-12-20T12:00:00.000002Z', id: id(2) } },
    ]);
  });

  it('página exata ou vazia: sem próximo cursor', async () => {
    const cheia = montar({ pendentes: [pendente(1), pendente(2)] }).service;
    expect((await cheia.listarPendentes(ana(), { limite: 2 })).proximoCursor).toBeNull();
    expect(await montar({}).service.listarPendentes(ana(), { limite: 2 })).toEqual({
      itens: [],
      proximoCursor: null,
    });
  });

  it.each([
    ['milissegundos', { abertaEm: '2026-12-20T12:00:00.000Z', id: id(1) }],
    ['ano 0000', { abertaEm: '0000-12-20T12:00:00.000000Z', id: id(1) }],
    ['mês 13', { abertaEm: '2026-13-20T12:00:00.000000Z', id: id(1) }],
    ['só o id', { id: id(1) }],
    ['texto', 'x'],
  ])('cursor com %s: 400 cursor_invalido', async (_caso, posicao) => {
    const cursor = Buffer.from(JSON.stringify(posicao)).toString('base64url');
    await expect(montar({}).service.listarPendentes(ana(), { limite: 2, cursor })).rejects.toMatchObject({
      status: 400,
      codigo: 'cursor_invalido',
    });
  });
});

describe('CentralDeAprovacoesService.historicoDo', () => {
  const rejeitada: SolicitacaoDoHistorico = {
    numero: 1,
    solicitacao: solicitacao(1, { status: 'rejeitada', versao: 2 }),
    decisoes: [
      {
        nivel: 1,
        usuarioId: BIA,
        decisao: 'rejeitar',
        justificativa: 'Valor acima do contrato',
        decididaEm: '2026-12-21T10:00:00.000Z',
      },
    ],
  };
  const aberta: SolicitacaoDoHistorico = { numero: 2, solicitacao: solicitacao(2), decisoes: [] };

  it('decisões com nome null de quem o RLS esconde; ações só na pendente', async () => {
    const lido = await montar({ historico: [aberta, rejeitada] }).service.historicoDo(ana(), TITULO);
    expect(lido.map(({ numero, status, acoesPermitidas }) => [numero, status, acoesPermitidas])).toEqual([
      [2, 'pendente', ['aprovar', 'rejeitar']],
      [1, 'rejeitada', []],
    ]);
    expect(lido[1]?.decisoes).toEqual([
      {
        nivel: 1,
        pessoa: { id: BIA, nome: null },
        decisao: 'rejeitar',
        justificativa: 'Valor acima do contrato',
        decididaEm: '2026-12-21T10:00:00.000Z',
      },
    ]);
    expect(lido[0]?.niveis).toEqual([
      {
        ordem: 1,
        aprovacoesMinimas: 1,
        papel: null,
        usuarios: [
          { id: ANA, nome: 'Ana' },
          { id: BIA, nome: null },
        ],
      },
    ]);
    expect(SolicitacaoDoHistoricoSchema.array().parse(lido)).toEqual(lido);
  });

  it('com o módulo desligado, a pendente aparece sem ações', async () => {
    const [lida] = await montar({ historico: [aberta] }).service.historicoDo(ana([]), TITULO);
    expect(lida).toMatchObject({ status: 'pendente', acoesPermitidas: [] });
  });

  it('dispensada sem retrato: regra e nível null, sem níveis', async () => {
    const dispensada = solicitacao(3, { status: 'dispensada', motivo: 'reenvio', alcada: null });
    const lido = await montar({
      historico: [{ numero: 3, solicitacao: dispensada, decisoes: [] }],
    }).service.historicoDo(ana(), TITULO);
    expect(lido).toMatchObject([{ regra: null, nivelAtual: null, niveis: [], acoesPermitidas: [] }]);
    expect(SolicitacaoDoHistoricoSchema.array().parse(lido)).toEqual(lido);
  });

  it('excesso na baixa: aparece no histórico com o motivo dele e cabe no contrato', async () => {
    const motivo = 'excesso_na_baixa';
    const encerrado = solicitacao(4, { status: 'aprovada', motivo, excesso: excessoPedidoPor(ANA) });
    const lido = await montar({
      historico: [{ numero: 4, solicitacao: encerrado, decisoes: [] }, aberta],
    }).service.historicoDo(ana(), TITULO);
    expect(lido).toMatchObject([
      { numero: 4, status: 'aprovada', motivo, excesso: EXCESSO_NO_PAINEL, acoesPermitidas: [] },
      { numero: 2, excesso: null },
    ]);
    expect(SolicitacaoDoHistoricoSchema.array().parse(lido)).toEqual(lido);
  });

  it.each([
    ['quem pediu o excesso não decide (D73)', [BIA, ANA], []],
    ['quem não pediu decide', [BIA], ['aprovar', 'rejeitar']],
  ])('%s', async (_caso, solicitantes, acoesPermitidas) => {
    const pedido = solicitacao(5, { motivo: 'excesso_na_baixa', excesso: excessoPedidoPor(...solicitantes) });
    const [lida] = await montar({
      historico: [{ numero: 5, solicitacao: pedido, decisoes: [] }],
    }).service.historicoDo(ana(), TITULO);
    expect(lida?.acoesPermitidas).toEqual(acoesPermitidas);
  });

  it('título que nunca precisou de aprovação: vazio; de outra empresa: 404', async () => {
    expect(await montar({}).service.historicoDo(ana(), TITULO)).toEqual([]);
    await expect(montar({ tituloExiste: false }).service.historicoDo(ana(), TITULO)).rejects.toMatchObject({
      status: 404,
      codigo: 'nao_encontrado',
    });
  });
});
