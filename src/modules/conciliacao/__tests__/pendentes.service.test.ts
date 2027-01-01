// S7.9c · os contadores por dentro: totais das ativas, contas zeradas, prazo e retrato únicos.
import { expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { ContaDaEmpresa } from '../../contas-financeiras/services/contas-para-conciliar.service.js';
import { PendentesMapper } from '../mappers/pendentes.mapper.js';
import { PendentesNoLivroSchema, PendentesSchema } from '../openapi/pendentes.respostas.js';
import { PendentesService } from '../services/pendentes.service.js';

const uuid = (fim: number): string => `019b0000-0000-7000-8000-${String(fim).padStart(12, '0')}`;
const EMPRESA = uuid(2);
const ATOR = Ator.doVinculo(
  { usuarioId: uuid(1), organizacaoId: EMPRESA, papel: 'financeiro' },
  ModulosAtivos.daAssinatura(['bancario']),
);
const [BANCO, OUTRO, CAIXA, INATIVA] = [uuid(11), uuid(12), uuid(13), uuid(14)];
const CONTAS: ContaDaEmpresa[] = [
  { id: BANCO, ativa: true },
  { id: OUTRO, ativa: true },
  { id: CAIXA, ativa: true },
  { id: INATIVA, ativa: false },
];
const PERIODO = { inicio: '2026-12-01', fim: '2026-12-20' };

function montar(contas: ContaDaEmpresa[] = CONTAS): { servico: PendentesService; chamadas: unknown[] } {
  const chamadas: unknown[] = [];
  const servico = new PendentesService({
    banco: {
      comTenant: async (_ator, operacao, opcoes) => {
        chamadas.push(opcoes);
        return operacao(txInerte());
      },
    },
    ajuste: {
      preparar: async (_tx, prazoMs) => {
        chamadas.push(prazoMs);
        return Promise.resolve();
      },
    },
    contas: { todas: async () => Promise.resolve(contas) },
    extrato: {
      porConta: async (_tx, organizacaoId) => {
        chamadas.push(organizacaoId);
        const linhas = new Map([BANCO, OUTRO, INATIVA].map((id, i) => [id, i + 2]));
        return Promise.resolve({ linhas, periodos: new Map([[BANCO, PERIODO]]) });
      },
    },
    livro: {
      pendentesPorConta: async (_tx, organizacaoId) => {
        chamadas.push(organizacaoId);
        return Promise.resolve([
          { contaId: OUTRO, pendentes: 5, nascidasDoExtrato: 2 },
          { contaId: INATIVA, pendentes: 7, nascidasDoExtrato: 7 },
        ]);
      },
    },
    mapper: new PendentesMapper(),
  });
  return { servico, chamadas };
}

const PREPARO = [{ retratoUnico: true, timeoutMs: 5000 }, 5000, EMPRESA];

it('linhas: o total é das ativas; a inativa sai à parte e as zeradas continuam na lista', async () => {
  const { servico, chamadas } = montar();
  const dto = await servico.noExtrato(ATOR);
  expect(dto).toEqual({
    linhasPendentes: 5,
    emContasInativas: { linhasPendentes: 4 },
    contas: [
      { contaId: BANCO, ativa: true, periodo: PERIODO, linhasPendentes: 2 },
      { contaId: OUTRO, ativa: true, periodo: null, linhasPendentes: 3 },
      { contaId: CAIXA, ativa: true, periodo: null, linhasPendentes: 0 },
      { contaId: INATIVA, ativa: false, periodo: null, linhasPendentes: 4 },
    ],
  });
  expect(PendentesSchema.parse(dto)).toEqual(dto);
  expect(chamadas).toEqual(PREPARO);
});

it('livro: as nascidas do extrato do topo também são só das ativas', async () => {
  const { servico, chamadas } = montar();
  const dto = await servico.noLivro(ATOR);
  expect(dto).toEqual({
    movimentacoesPendentes: 5,
    nascidasDoExtrato: 2,
    emContasInativas: { movimentacoesPendentes: 7 },
    contas: [
      { contaId: BANCO, ativa: true, movimentacoesPendentes: 0, nascidasDoExtrato: 0 },
      { contaId: OUTRO, ativa: true, movimentacoesPendentes: 5, nascidasDoExtrato: 2 },
      { contaId: CAIXA, ativa: true, movimentacoesPendentes: 0, nascidasDoExtrato: 0 },
      { contaId: INATIVA, ativa: false, movimentacoesPendentes: 7, nascidasDoExtrato: 7 },
    ],
  });
  expect(PendentesNoLivroSchema.parse(dto)).toEqual(dto);
  expect(chamadas).toEqual(PREPARO);
});

it('empresa sem conta: zeros', async () => {
  const { servico } = montar([]);
  expect(await servico.noExtrato(ATOR)).toEqual({
    linhasPendentes: 0,
    emContasInativas: { linhasPendentes: 0 },
    contas: [],
  });
});
