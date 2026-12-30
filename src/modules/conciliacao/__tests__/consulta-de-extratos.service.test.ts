// S7.9b · GET /extratos por dentro: página, cursor, contagens numa consulta só e o DTO de cada situação.
import { expect, it } from 'vitest';
import { capturarAppError } from '../../../domain/estados/__tests__/capturar-app-error.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { OpcoesDeTransacao } from '../../../infra/db/banco.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import type { ConsultaDoExtrato, LinhaNaLista } from '../../extratos/services/linhas-do-extrato.service.js';
import { type LinhaDoExtratoDto, LinhaDoExtratoMapper } from '../mappers/linha-do-extrato.mapper.js';
import { LinhaDoExtratoSchema } from '../openapi/extratos.respostas.js';
import { ConsultaDeExtratosService } from '../services/consulta-de-extratos.service.js';
import type { EntradaListarExtratos } from '../validators/listar-extratos.validator.js';

const uuid = (fim: number): string => `019b0000-0000-7000-8000-${String(fim).padStart(12, '0')}`;
const [EMPRESA, CONTA, CONCILIACAO] = [uuid(2), uuid(3), uuid(21)];

const atorCom = (papel: Papel): Ator =>
  Ator.doVinculo(
    { usuarioId: uuid(1), organizacaoId: EMPRESA, papel },
    ModulosAtivos.daAssinatura(['bancario']),
  );
const ATOR = atorCom('admin_empresa');

const PENDENTE: LinhaNaLista = {
  id: uuid(11),
  contaId: CONTA,
  importacaoId: uuid(31),
  data: DataDeNegocio.deTexto('2026-12-10'),
  valor: Dinheiro.deTextoComSinal('-1500.00'),
  descricao: 'PIX',
  documento: null,
  anulada: false,
  conciliacaoId: null,
};
const CONCILIADA: LinhaNaLista = {
  ...PENDENTE,
  id: uuid(12),
  documento: '000123',
  conciliacaoId: CONCILIACAO,
};
const ANULADA: LinhaNaLista = { ...PENDENTE, id: uuid(13), anulada: true };

interface Lida {
  readonly pagina: Pagina<LinhaDoExtratoDto>;
  readonly consulta: ConsultaDoExtrato | undefined;
  /** Os ids de cada consulta das contagens. */
  readonly contadas: readonly (readonly string[])[];
  readonly opcoes: OpcoesDeTransacao | undefined;
  /** O prazo da consulta no próprio banco. */
  readonly prazos: readonly number[];
}

async function listar(
  linhas: readonly LinhaNaLista[],
  mudancas: Partial<EntradaListarExtratos> = {},
  ator = ATOR,
): Promise<Lida> {
  const contadas: (readonly string[])[] = [];
  const prazos: number[] = [];
  let consulta: ConsultaDoExtrato | undefined;
  let opcoes: OpcoesDeTransacao | undefined;
  const servico = new ConsultaDeExtratosService({
    banco: {
      comTenant: async (_ator, operacao, recebidas) => {
        opcoes = recebidas;
        return operacao(txInerte());
      },
    },
    ajuste: {
      preparar: async (_tx, prazoMs) => {
        prazos.push(prazoMs);
        return Promise.resolve();
      },
    },
    contas: { exigirDaEmpresa: async () => Promise.resolve() },
    extrato: {
      listar: async (_tx, recebida) => {
        consulta = recebida;
        return Promise.resolve([...linhas]);
      },
    },
    conciliacoes: {
      tamanhosDas: async (_tx, { ids }) => {
        contadas.push(ids);
        return Promise.resolve(ids.map((id) => ({ id, linhas: 2, movimentacoes: 3 })));
      },
    },
    mapper: new LinhaDoExtratoMapper(),
  });
  const pagina = await servico.listar(ator, { contaId: CONTA, limite: 50, ...mudancas });
  return { pagina, consulta, contadas, opcoes, prazos };
}

it('cada situação com a conciliação e as ações dela; a resposta bate com o contrato', async () => {
  const { pagina, opcoes, prazos } = await listar([PENDENTE, CONCILIADA, ANULADA]);
  expect(pagina.itens).toEqual([
    {
      id: PENDENTE.id,
      contaId: CONTA,
      importacaoId: PENDENTE.importacaoId,
      data: '2026-12-10',
      valor: '-1500.00',
      descricao: 'PIX',
      documento: null,
      situacao: 'pendente',
      conciliacao: null,
      acoesPermitidas: ['conciliar', 'criar_movimentacao'],
    },
    expect.objectContaining({
      documento: '000123',
      situacao: 'conciliada',
      conciliacao: {
        id: CONCILIACAO,
        quantidadeDeLinhas: 2,
        quantidadeDeMovimentacoes: 3,
        acoesPermitidas: ['desfazer'],
      },
      acoesPermitidas: [],
    }),
    expect.objectContaining({ situacao: 'anulada', conciliacao: null, acoesPermitidas: [] }),
  ]);
  for (const item of pagina.itens) expect(LinhaDoExtratoSchema.parse(item)).toEqual(item);
  expect([opcoes, prazos]).toEqual([{ retratoUnico: true, timeoutMs: 5000 }, [5000]]);
});

it('sem conciliacao.desfazer nem as da linha, nenhuma ação', async () => {
  const { pagina } = await listar([PENDENTE, CONCILIADA], {}, atorCom('leitura'));
  expect(pagina.itens.map((item) => [item.acoesPermitidas, item.conciliacao?.acoesPermitidas])).toEqual([
    [[], undefined],
    [[], []],
  ]);
});

it('conta uma vez cada conciliação da página, sem a da linha além dela', async () => {
  const alem = { ...CONCILIADA, id: uuid(15), conciliacaoId: uuid(22) };
  const lida = await listar([CONCILIADA, { ...CONCILIADA, id: uuid(14) }, alem], { limite: 2 });
  expect(lida.contadas).toEqual([[CONCILIACAO]]);
  expect(lida.pagina.itens).toHaveLength(2);
  expect((await listar([PENDENTE])).contadas).toEqual([]);
});

it('o cursor leva da última linha à página seguinte; a página exata não tem próxima', async () => {
  const cortada = await listar([PENDENTE, CONCILIADA], { limite: 1, situacao: 'pendente' });
  const { conta, filtros, apos, quantos } = cortada.consulta ?? {};
  expect([conta, filtros, apos, quantos]).toEqual([
    { organizacaoId: EMPRESA, contaId: CONTA },
    { situacao: 'pendente' },
    null,
    2,
  ]);
  const seguinte = await listar([], { cursor: cortada.pagina.proximoCursor ?? '' });
  expect(seguinte.consulta?.apos).toEqual({ data: '2026-12-10', id: PENDENTE.id });
  expect((await listar([PENDENTE, CONCILIADA], { limite: 2 })).pagina.proximoCursor).toBeNull();
});

it('400 cursor_invalido', async () => {
  const erro: unknown = await listar([], { cursor: 'lixo' }).catch((motivo: unknown) => motivo);
  const { status, codigo } = capturarAppError(() => {
    throw erro;
  });
  expect([status, codigo]).toEqual([400, 'cursor_invalido']);
});

it('conciliação ativa sem tamanho é defeito: não inventa quantidades', () => {
  expect(() => new LinhaDoExtratoMapper().paraDto(CONCILIADA, new Map(), ATOR)).toThrow('itens ativos');
});
