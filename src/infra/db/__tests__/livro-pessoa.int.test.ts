// S6.F3 · migration 08h movimentacoes_pessoa, cenário 5: o que o banco recusa, para a aplicação e o dono.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comoApp, dono, encerrarPools, type Executor, inserirPessoa } from './cenario-de-cadastros.js';
import {
  classificado,
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  esperarRecusa,
  estornoDe,
  lancar,
  type NovoLancamento,
  recusaCom,
  transferencia,
} from './cenario-do-livro.js';

let empresa: EmpresaDoLivro;
let outraPessoa: string;
let deOutraEmpresa: string;

beforeAll(async () => {
  empresa = await criarEmpresaDoLivro();
  outraPessoa = await inserirPessoa({ organizacaoId: empresa.organizacaoId, ehFornecedor: true });
  deOutraEmpresa = (await criarEmpresaDoLivro()).pessoaId;
});
afterAll(async () => {
  await encerrarPools();
});

const CHECK = { code: '23514', constraint: 'movimentacoes_pessoa_ck' };
const FK = { code: '23503', constraint: 'movimentacoes_pessoa_fk' };
const DO_TITULO = recusaCom('23514', 'a pessoa da movimentação não é a do título');
const DA_ORIGINAL = recusaCom('23514', 'o estorno repete a pessoa da original');

const pagamento = (dados: NovoLancamento = {}): NovoLancamento => ({
  id: randomUUID(),
  tipo: 'pagamento',
  alocacoes: [{ parcelaId: empresa.aPagar, principal: '10.00' }],
  ...dados,
});
const recebimento = (dados: NovoLancamento = {}): NovoLancamento => ({
  id: randomUUID(),
  tipo: 'recebimento',
  sentido: 'entrada',
  alocacoes: [{ parcelaId: empresa.aReceber, principal: '10.00' }],
  ...dados,
});

describe('movimentacoes.pessoa_id (D87)', () => {
  it('pagamento e recebimento sem pessoa são recusados', async () => {
    for (const baixa of [pagamento, recebimento]) {
      await esperarRecusa(empresa, [baixa({ pessoaId: null })], CHECK);
    }
  });

  it.each([
    ['tarifa', 'saida'],
    ['rendimento', 'entrada'],
    ['ajuste_saldo', 'saida'],
  ])('%s com pessoa é recusada', async (tipo, sentido) => {
    const { pessoaId } = empresa;
    await esperarRecusa(empresa, [classificado({ tipo, sentido, pessoaId })], CHECK);
  });

  it('transferência com pessoa é recusada', async () => {
    const pernas = transferencia(empresa).map((perna) => ({ ...perna, pessoaId: empresa.pessoaId }));
    await esperarRecusa(empresa, pernas, CHECK);
  });

  it('a pessoa que não é a do título é recusada', async () => {
    for (const baixa of [pagamento, recebimento]) {
      await esperarRecusa(empresa, [baixa({ pessoaId: outraPessoa })], DO_TITULO);
    }
  });

  it('o estorno repete a da original: outra, nenhuma ou alguma onde não há são recusadas', async () => {
    const [original, tarifa] = [pagamento(), classificado({ id: randomUUID() })];
    await lancar(empresa, original, tarifa);
    for (const pessoaId of [outraPessoa, null]) {
      await esperarRecusa(empresa, [estornoDe(original, { pessoaId })], DA_ORIGINAL);
    }
    await esperarRecusa(empresa, [estornoDe(tarifa, { pessoaId: outraPessoa })], DA_ORIGINAL);
    await expect(lancar(empresa, estornoDe(original), estornoDe(tarifa))).resolves.toHaveLength(2);
  });

  it('pessoa de outra empresa ou inexistente é recusada, na baixa', async () => {
    for (const pessoaId of [deOutraEmpresa, randomUUID()]) {
      await esperarRecusa(empresa, [pagamento({ pessoaId })], FK);
    }
  });

  it('depois de gravada não muda, nem pelo dono; a aplicação nem tem o UPDATE', async () => {
    const original = pagamento();
    await lancar(empresa, original);
    const trocar = async (x: Executor): Promise<unknown> =>
      x.query('update movimentacoes set pessoa_id = $2 where id = $1', [original.id, outraPessoa]);
    const imutavel = recusaCom('42501', 'tabela movimentacoes é imutável');
    await expect(trocar(dono)).rejects.toMatchObject(imutavel);
    const { organizacaoId, usuarioId } = empresa;
    const pelaAplicacao = comoApp({ organizacaoId, usuarioId }, trocar);
    const semGrant = { code: '42501', message: 'permission denied for table movimentacoes' };
    await expect(pelaAplicacao).rejects.toMatchObject(semGrant);
  });
});
