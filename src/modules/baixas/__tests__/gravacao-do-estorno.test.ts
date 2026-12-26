// S6.F3 · o estorno leva a pessoa da original, não a do título (D87). Pela rota as duas são sempre iguais,
// porque o título com baixa viva não troca de pessoa: só aqui dá para separá-las.
import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { LancamentoDoEstorno } from '../../movimentacoes/services/livro-da-baixa.service.js';
import { GravacaoDoEstorno } from '../services/gravacao-do-estorno.js';
import { centavos, dia, ORIGEM } from './apoio-do-nucleo.js';

const ator = Ator.doVinculo(
  { usuarioId: 'usuario', organizacaoId: 'empresa', papel: 'admin_empresa' },
  ModulosAtivos.semAssinatura(),
);
const linha = { contaId: 'conta', valor: centavos(100_000n) };
const original = {
  ...linha,
  id: 'baixa',
  tipo: 'pagamento',
  sentido: 'saida',
  dataEfetiva: dia('2026-12-01'),
  descricao: 'Aluguel',
  pessoaId: 'da-epoca',
  estornoDeId: null,
  estornoId: null,
  parId: null,
  alocacoes: [],
} as const;
const titulo = {
  id: 'titulo',
  tipo: 'pagar',
  status: 'liquidado',
  descricao: 'Aluguel',
  pessoaId: 'de-agora',
  aprovadoEm: null,
  versao: 2,
} as const;

describe('GravacaoDoEstorno', () => {
  it('RN-04, D87: lança com a pessoa que a original guardou', async () => {
    const lancados: LancamentoDoEstorno[] = [];
    const gravacao = new GravacaoDoEstorno({
      livro: {
        lancarEstorno: async (_tx, lancamento) => {
          lancados.push(lancamento);
          return Promise.resolve('estorno');
        },
      },
      titulos: { desfazer: async () => Promise.resolve() },
      auditor: { registrarLote: async () => Promise.resolve() },
    });
    const gravado = await gravacao.gravar(txInerte(), {
      ator,
      origem: ORIGEM,
      chaveIdempotencia: 'chave',
      justificativa: 'Pago na conta errada',
      original,
      inversa: { ...linha, tipo: 'estorno', sentido: 'entrada', dataEfetiva: dia('2026-12-21') },
      titulos: [titulo],
      parcelas: [],
    });
    expect(gravado).toMatchObject({ id: 'estorno', estornoDeId: 'baixa' });
    expect(lancados).toMatchObject([{ pessoaId: 'da-epoca', estornoDeId: 'baixa', sentido: 'entrada' }]);
  });
});
