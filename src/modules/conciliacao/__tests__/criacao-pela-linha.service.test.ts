// S7.7b (QA) · a ordem dentro de `CriacaoPelaLinhaService`: a linha é lida duas vezes, a segunda depois das
// travas, e só então o livro, a conciliação e a conferência do COMMIT.
import { describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Avulsa } from '../../../domain/baixas/avulsa.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { ErroConflito } from '../../../shared/errors/index.js';
import { centavos, data } from '../../../domain/titulos/__tests__/apoio.js';
import type { AvulsaDto } from '../../avulsas/services/lancamento-de-avulsa.service.js';
import type { ConciliacaoDto } from '../mappers/conciliacao.mapper.js';
import { CriacaoPelaLinhaMapper } from '../mappers/criacao-pela-linha.mapper.js';
import { CriacaoPelaLinhaService, type PedidoPelaLinha } from '../services/criacao-pela-linha.service.js';

const HOJE = data('2026-12-29');
const LINHA = {
  id: 'linha',
  contaId: 'conta',
  data: data('2026-12-15'),
  valor: centavos(-1290),
  anulada: false,
  conciliado: false,
};
const ATOR = Ator.doVinculo(
  { usuarioId: 'caio', organizacaoId: 'empresa', papel: 'financeiro' },
  ModulosAtivos.semAssinatura(),
);
const PEDIDO: PedidoPelaLinha = {
  ator: ATOR,
  linhaId: 'linha',
  entrada: { tipo: 'tarifa', descricao: 'Cesta', categoriaId: 'categoria', centroDeCustoId: null },
  chave: 'chave',
  origem: { ip: null, userAgent: null, requestId: 'pedido' },
};
const MOVIMENTACAO: AvulsaDto = {
  id: 'mov',
  tipo: 'tarifa',
  sentido: 'saida',
  contaId: 'conta',
  valor: '12.90',
  dataEfetiva: '2026-12-15',
  descricao: 'Cesta',
  categoriaId: 'categoria',
  centroDeCustoId: null,
  parId: null,
  acoesPermitidas: ['estornar'],
};
const CONCILIACAO: ConciliacaoDto = {
  id: 'conciliacao',
  contaId: 'conta',
  status: 'ativa',
  linhaIds: ['linha'],
  movimentacaoIds: ['mov'],
  total: '-12.90',
  versao: 1,
  acoesPermitidas: [],
};

interface Montada {
  readonly passos: string[];
  readonly service: CriacaoPelaLinhaService;
}

/** `recusaNaLeitura`: em qual das leituras da linha (1 ou 2) ela já não está livre. */
function montar(recusaNaLeitura = 0): Montada {
  const passos: string[] = [];
  const anotar = async <T>(passo: string, valor: T): Promise<T> => {
    passos.push(passo);
    return Promise.resolve(valor);
  };
  let leituras = 0;
  const exigirLivre = async (): Promise<typeof LINHA> => {
    leituras += 1;
    if (leituras === recusaNaLeitura) throw new ErroConflito('linha_ja_conciliada', { linhaIds: ['linha'] });
    return anotar('linha', LINHA);
  };
  const service = new CriacaoPelaLinhaService({
    transacao: { executar: async (_quem, gravar) => gravar(txInerte(), HOJE) },
    linhas: { exigirLivre },
    lancamento: {
      conferir: async (_tx, { dados }) => anotar('travas', Avulsa.lancar(dados, HOJE, 'conciliacao')),
      gravar: async () => anotar('livro', MOVIMENTACAO),
    },
    ligacao: { ligar: async () => anotar('conciliação', CONCILIACAO) },
    conciliacoes: { conferir: async () => anotar('conferência', undefined) },
    mapper: new CriacaoPelaLinhaMapper(),
  });
  return { passos, service };
}

describe('CriacaoPelaLinhaService (S7.7b)', () => {
  it('lê a linha antes e depois das travas, grava, concilia e confere por último', async () => {
    const { passos, service } = montar();
    await expect(service.criar(PEDIDO)).resolves.toEqual({
      movimentacao: { ...MOVIMENTACAO, acoesPermitidas: [] },
      conciliacao: CONCILIACAO,
    });
    expect(passos).toEqual(['linha', 'travas', 'linha', 'livro', 'conciliação', 'conferência']);
  });

  it.each([
    { leitura: 1, ate: [] },
    { leitura: 2, ate: ['linha', 'travas'] },
  ])('recusada na leitura $leitura: nada é gravado', async ({ leitura, ate }) => {
    const { passos, service } = montar(leitura);
    await expect(service.criar(PEDIDO)).rejects.toMatchObject({ codigo: 'linha_ja_conciliada' });
    expect(passos).toEqual(ate);
  });
});
