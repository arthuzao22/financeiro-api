// S6.7a · o estorno no livro e a leitura por id, com RLS, GRANTs e gatilhos reais.
import { afterAll, describe, expect, it } from 'vitest';
import { montarLivroDaBaixa } from '../../../composicao/movimentacoes.js';
import type { Tx } from '../../../infra/db/banco.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  classificado,
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  lancarUm,
  saldoDe,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { mensagemDaChecagem } from '../../../infra/sqlstate/violacao-de-checagem.js';
import { restricaoDaUnicidade } from '../../../infra/sqlstate/violacao-de-unicidade.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import type { LancamentoDoEstorno, MovimentacaoGravada } from '../services/livro-da-baixa.service.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const livro = montarLivroDaBaixa();

/** O inverso de uma saída de R$ 10,00 na conta da empresa. */
const estornoDa = (empresa: EmpresaDoLivro, estornoDeId: string): LancamentoDoEstorno => ({
  organizacaoId: empresa.organizacaoId,
  chaveIdempotencia: novoUuidV7(),
  estornoDeId,
  pessoaId: null,
  contaId: empresa.contaId,
  sentido: 'entrada',
  valor: Dinheiro.deTexto('10.00'),
  dataEfetiva: DataDeNegocio.deTexto('2026-12-15'),
  descricao: 'Estorno: Lançamento',
  criadoPor: empresa.usuarioId,
});

const estornar = async (empresa: EmpresaDoLivro, lancamento: LancamentoDoEstorno): Promise<string> =>
  banco.comTenant(empresa, async (tx) => livro.lancarEstorno(tx, lancamento));

const ler = async (empresa: EmpresaDoLivro, id: string): Promise<MovimentacaoGravada | null> =>
  banco.comTenant(empresa, async (tx) => livro.buscarPorId(tx, { ...empresa, id }));

const erroDe = async (acao: Promise<unknown>): Promise<unknown> =>
  acao.then(
    () => null,
    (erro: unknown) => erro,
  );

const tarifaDe = async (empresa: EmpresaDoLivro): Promise<string> =>
  lancarUm(empresa, classificado({ valor: '10.00' }));

describe('LivroDaBaixaService: estorno', () => {
  it('lança a linha inversa, que volta o saldo, e as duas se apontam', async () => {
    const empresa = await criarEmpresaDoLivro();
    const antes = await saldoDe(empresa.contaId);
    const id = await tarifaDe(empresa);
    expect(await saldoDe(empresa.contaId)).not.toBe(antes);
    expect(await ler(empresa, id)).toMatchObject({ sentido: 'saida', estornoDeId: null, estornoId: null });

    const lancamento = estornoDa(empresa, id);
    const estornoId = await estornar(empresa, lancamento);

    expect(await saldoDe(empresa.contaId)).toBe(antes);
    expect(await ler(empresa, id)).toMatchObject({ id, tipo: 'tarifa', estornoDeId: null, estornoId });
    const { organizacaoId, chaveIdempotencia } = lancamento;
    const pelaChave = await banco.comTenant(empresa, async (tx) =>
      livro.buscarPorChave(tx, { organizacaoId, chaveIdempotencia }),
    );
    expect(await ler(empresa, estornoId)).toEqual(pelaChave);
    expect(JSON.parse(JSON.stringify(pelaChave))).toEqual({
      id: estornoId,
      tipo: 'estorno',
      sentido: 'entrada',
      contaId: empresa.contaId,
      dataEfetiva: '2026-12-15',
      valor: '10.00',
      descricao: 'Estorno: Lançamento',
      pessoaId: null,
      estornoDeId: id,
      estornoId: null,
      parId: null,
      alocacoes: [],
    });
  });

  it('o segundo estorno da mesma é barrado pelo índice único, e o saldo não anda', async () => {
    const empresa = await criarEmpresaDoLivro();
    const id = await tarifaDe(empresa);
    await estornar(empresa, estornoDa(empresa, id));
    const saldo = await saldoDe(empresa.contaId);
    const erro = await erroDe(estornar(empresa, estornoDa(empresa, id)));
    expect(restricaoDaUnicidade(erro)).toBe('movimentacoes_estorno_de_uk');
    expect(await saldoDe(empresa.contaId)).toBe(saldo);
  });

  it('a de outra empresa não é lida, nem sem o RLS para escondê-la, e não é estornada', async () => {
    const [empresa, outra] = [await criarEmpresaDoLivro(), await criarEmpresaDoLivro()];
    const id = await tarifaDe(empresa);
    expect(await ler(outra, id)).toBeNull();
    const { organizacaoId } = outra;
    const semRls = async (tx: Tx): Promise<unknown> => livro.buscarPorId(tx, { organizacaoId, id });
    expect(await banco.comSistema(semRls)).toBeNull();
    const saldo = await saldoDe(outra.contaId);
    await expect(estornar(outra, estornoDa(outra, id))).rejects.toThrow('movimentacoes_estorno_de_fk');
    expect(await saldoDe(outra.contaId)).toBe(saldo);
    expect(await ler(empresa, id)).toMatchObject({ estornoId: null });
  });

  it('a baixa vem com as alocações; estorno sem devolver a parcela é barrado no fechamento', async () => {
    const empresa = await criarEmpresaDoLivro();
    const { aPagar: parcelaId } = empresa;
    const alocacoes = [{ parcelaId, principal: '10.00' }];
    const id = await lancarUm(empresa, { tipo: 'pagamento', valor: '10.00', alocacoes });
    const lida = await ler(empresa, id);
    expect(lida?.alocacoes.map((a) => [a.parcelaId, a.principal.paraDecimal()])).toEqual([
      [parcelaId, '10.00'],
    ]);
    let fechando = false;
    const soOLivro = banco.comTenant(empresa, async (tx) => {
      await livro.lancarEstorno(tx, { ...estornoDa(empresa, id), pessoaId: empresa.pessoaId });
      fechando = true;
      await livro.conferirFechamento(tx);
      throw new Error('passou do fechamento');
    });
    expect(mensagemDaChecagem(await erroDe(soOLivro))).toBe(
      'parcelas: valor_baixado diferente do principal das baixas não estornadas',
    );
    expect(fechando).toBe(true);
    expect(await ler(empresa, id)).toMatchObject({ estornoId: null });
  });
});
