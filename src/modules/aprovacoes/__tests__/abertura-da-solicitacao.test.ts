import { describe, expect, it } from 'vitest';
import { montarExecutorDeTransicao } from '../../../composicao/transicoes.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Auditor, type RegistroDeAuditoria } from '../../../infra/auditoria/auditor.js';
import type { EventoDeDominio } from '../../../infra/transicoes/portas.js';
import type { RegraGravada } from '../repositories/regras-de-aprovacao.repository.js';
import { SolicitacoesRepository, type NovaSolicitacao } from '../repositories/solicitacoes.repository.js';
import { RegistroDaAbertura } from '../services/registro-da-abertura.js';
import { retratoDaSolicitacao } from '../services/retrato-da-solicitacao.js';
import { SolicitacoesService } from '../services/solicitacoes.service.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';

const REGRA: RegraGravada = {
  id: 'regra',
  nome: 'Marketing',
  prioridade: 7,
  ativo: true,
  tipoTitulo: 'pagar',
  valorMinimo: Dinheiro.deTexto('5000.00'),
  valorMaximo: null,
  categoriaIds: ['c1'],
  centroDeCustoIds: [],
  niveis: [
    { ordem: 1, aprovacoesMinimas: 2, usuarioIds: ['bia', 'ana'], papel: null },
    { ordem: 2, aprovacoesMinimas: 1, usuarioIds: [], papel: 'admin_empresa' },
  ],
  versao: 3,
};

const RETRATO = {
  id: 'regra',
  nome: 'Marketing',
  valorMinimo: '5000.00',
  valorMaximo: null,
  categoriaIds: ['c1'],
  centroDeCustoIds: [],
  niveis: [
    { ordem: 1, aprovacoesMinimas: 2, usuarioIds: ['bia', 'ana'], papel: null },
    { ordem: 2, aprovacoesMinimas: 1, usuarioIds: [], papel: 'admin_empresa' },
  ],
};

describe('retratoDaSolicitacao (D62 c)', () => {
  it('id, nome, faixa, destinos e níveis com exatamente 4 chaves, pessoas na ordem gravada', () => {
    expect(retratoDaSolicitacao(REGRA)).toStrictEqual(RETRATO);
  });
});

describe('SolicitacoesService.abrir', () => {
  it('grava o retrato da regra, audita aprovacao.abrir com o número gravado e publica aprovacao.aberta', async () => {
    const gravadas: NovaSolicitacao[] = [];
    const solicitacoes = new SolicitacoesRepository();
    solicitacoes.inserir = async (_tx, nova) => Promise.resolve(gravadas.push(nova));
    const eventos: EventoDeDominio[] = [];
    const registros: RegistroDeAuditoria[] = [];
    const auditor = new Auditor();
    auditor.registrar = async (_tx, registro) => {
      registros.push(registro);
      return Promise.resolve();
    };
    const outbox = {
      publicar: async (_tx: unknown, evento: EventoDeDominio) => Promise.resolve(void eventos.push(evento)),
    };
    const service = new SolicitacoesService({
      solicitacoes,
      executor: montarExecutorDeTransicao(),
      auditor,
      abertura: new RegistroDaAbertura({ auditor, outbox }),
    });
    const ator = Ator.doVinculo(
      { usuarioId: 'caio', organizacaoId: 'empresa', papel: 'financeiro' },
      ModulosAtivos.daAssinatura(['aprovacoes']),
    );
    const requisicao = { ip: null, userAgent: null, requestId: 'req' };

    await service.abrir(txInerte(), {
      tituloId: 'titulo',
      regra: REGRA,
      motivo: 'criacao',
      ator,
      requisicao,
    });

    const [gravada] = gravadas;
    expect(gravada).toMatchObject({
      organizacaoId: 'empresa',
      tituloId: 'titulo',
      regraId: 'regra',
      motivo: 'criacao',
      retrato: RETRATO,
    });
    expect(registros).toEqual([
      {
        organizacaoId: 'empresa',
        usuarioId: 'caio',
        acao: 'aprovacao.abrir',
        entidadeTipo: 'aprovacao',
        entidadeId: gravada?.id,
        depois: {
          tituloId: 'titulo',
          numero: 1,
          motivo: 'criacao',
          regraId: 'regra',
          regraNome: 'Marketing',
        },
        origem: requisicao,
      },
    ]);
    expect(eventos).toEqual([
      {
        organizacaoId: 'empresa',
        tipo: 'aprovacao.aberta',
        agregadoTipo: 'aprovacao',
        agregadoId: gravada?.id,
        payload: { motivo: 'criacao', autorId: 'caio' },
      },
    ]);
  });
});
