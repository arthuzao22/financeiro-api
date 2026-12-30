// S7.9b · cada linha do extrato com a conciliação dela, em duas consultas.
import { expect, it } from 'vitest';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { LinhaLida } from '../repositories/linhas-do-extrato.repository.js';
import { LinhasDoExtratoService } from '../services/linhas-do-extrato.service.js';

const uuid = (fim: number): string => `019b0000-0000-7000-8000-${String(fim).padStart(12, '0')}`;
const CONTA = { organizacaoId: uuid(1), contaId: uuid(2) };

const linha = (id: string): LinhaLida => ({
  id,
  contaId: CONTA.contaId,
  importacaoId: uuid(3),
  data: DataDeNegocio.deTexto('2026-12-10'),
  valor: Dinheiro.deTextoComSinal('-12.90'),
  descricao: 'TARIFA',
  documento: null,
  anulada: false,
});

async function listar(lidas: LinhaLida[]): Promise<{ conciliacoes: unknown[]; perguntadas: unknown[] }> {
  const perguntadas: unknown[] = [];
  const servico = new LinhasDoExtratoService({
    listar: async () => Promise.resolve(lidas),
    conciliadas: async (_tx, pergunta) => {
      perguntadas.push(pergunta);
      return Promise.resolve([{ linhaId: uuid(12), conciliacaoId: uuid(22) }]);
    },
  });
  const linhas = await servico.listar(txInerte(), { conta: CONTA, filtros: {}, apos: null, quantos: 51 });
  return { conciliacoes: linhas.map(({ id, conciliacaoId }) => [id, conciliacaoId]), perguntadas };
}

it('a conciliação vai para a linha dela; as outras ficam sem', async () => {
  expect(await listar([linha(uuid(11)), linha(uuid(12))])).toEqual({
    conciliacoes: [
      [uuid(11), null],
      [uuid(12), uuid(22)],
    ],
    perguntadas: [{ organizacaoId: CONTA.organizacaoId, ids: [uuid(11), uuid(12)] }],
  });
});

it('sem linhas, não pergunta pelas conciliações', async () => {
  expect(await listar([])).toEqual({ conciliacoes: [], perguntadas: [] });
});
