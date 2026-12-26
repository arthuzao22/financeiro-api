import { describe, expect, it } from 'vitest';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';
import { BaixaMultiplaMapper } from '../mappers/baixa-multipla.mapper.js';
import { ROTA_BAIXA_MULTIPLA } from '../openapi/baixa-multipla.openapi.js';
import { FachadaDeVariasParcelas } from '../services/fachada-de-varias-parcelas.js';
import type { BaixasEmCurso } from '../services/fachada-da-baixa.js';
import { RecusasJuntas } from '../services/recusas-juntas.js';
import { ATOR, dia, ORIGEM, titulosDoPedido } from './apoio-do-nucleo.js';

const titulo = (id: string): TituloParaBaixa => ({
  id,
  tipo: 'pagar',
  status: 'aberto',
  descricao: `Título ${id}`,
  pessoaId: 'fornecedor',
  aprovadoEm: null,
  versao: 2,
});

/** Uma parcela de cada título; o banco devolve por id, seja qual for a ordem do corpo. */
function emCursoDe(ids: readonly string[]): BaixasEmCurso {
  const pagamentos = ids.map((id) => ({ titulo: id, parcela: `p-${id}`, principal: 100n }));
  const quem = { ator: ATOR, origem: ORIGEM, chave: 'chave-0001' };
  const pedido = { ...quem, contaId: 'conta', dataEfetiva: dia('2027-03-10') };
  return {
    pedido: { ...pedido, titulos: titulosDoPedido(pagamentos) },
    travados: new Map(),
    hoje: dia('2027-03-10'),
  };
}

function fachadaCom(lidos: readonly string[]): { fachada: FachadaDeVariasParcelas; leituras: unknown[] } {
  const leituras: unknown[] = [];
  const fachada = new FachadaDeVariasParcelas({
    titulos: {
      lerVarios: async (_tx, chaves) => {
        leituras.push(chaves);
        return Promise.resolve(lidos.map(titulo));
      },
    },
    recusas: new RecusasJuntas(),
    mapper: new BaixaMultiplaMapper(),
  });
  return { fachada, leituras };
}

describe('FachadaDeVariasParcelas (S6.6c, D82)', () => {
  it('a operação é o operationId do contrato, e a transação dura até 15 s', () => {
    const { fachada } = fachadaCom([]);
    expect(fachada.operacao).toBe(ROTA_BAIXA_MULTIPLA.operacao);
    expect(fachada.transacao).toEqual({ timeoutMs: 15_000 });
  });

  it('a descrição padrão conta as parcelas', () => {
    const { fachada } = fachadaCom([]);
    expect(fachada.descricaoPadrao(emCursoDe(['t1']))).toBe('Baixa múltipla (1 parcela)');
    expect(fachada.descricaoPadrao(emCursoDe(['t1', 't2']))).toBe('Baixa múltipla (2 parcelas)');
  });

  it('relê os títulos numa leitura só e os devolve na ordem do corpo', async () => {
    const { fachada, leituras } = fachadaCom(['t1', 't2']);
    const { titulos, tituloDaParcela } = await fachada.reler(txInerte(), emCursoDe(['t2', 't1']));
    expect(leituras).toEqual([{ organizacaoId: 'empresa', ids: ['t2', 't1'] }]);
    expect(titulos.map(({ id }) => id)).toEqual(['t2', 't1']);
    expect([...tituloDaParcela]).toEqual([
      ['p-t2', 't2'],
      ['p-t1', 't1'],
    ]);
  });

  it('título que não volta na releitura é defeito, nunca uma resposta sem ele', async () => {
    const { fachada } = fachadaCom(['t1']);
    await expect(fachada.reler(txInerte(), emCursoDe(['t1', 't2']))).rejects.toThrow('releitura');
  });
});
