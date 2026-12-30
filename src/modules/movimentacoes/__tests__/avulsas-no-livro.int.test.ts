// S6.8a · transferência, tarifa, rendimento e ajuste no livro, e as referências de um lançamento (categoria,
// centro e contas), com RLS, GRANTs e gatilhos reais. As rotas são da S6.8c e da S6.8d.
import { afterAll, describe, expect, it } from 'vitest';
import { montarCentrosParaLancamento } from '../../../composicao/centros-de-custo.js';
import { montarContasParaLancamento } from '../../../composicao/contas-financeiras.js';
import { montarLivroDaBaixa, montarLivroDasAvulsas } from '../../../composicao/movimentacoes.js';
import { montarModulosDaEmpresa } from '../../../composicao/organizacoes.js';
import { montarCategoriasParaLancamento } from '../../../composicao/plano-de-contas.js';
import { Avulsa, type DadosDaAvulsa } from '../../../domain/baixas/avulsa.js';
import { Transferencia } from '../../../domain/baixas/transferencia.js';
import type { CodigoDeNatureza } from '../../../domain/plano-de-contas/natureza.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import {
  dono,
  encerrarPools,
  esperarQuemEspera,
  inserirAnalitica,
  inserirCategoria,
  inserirCentro,
  inserirConta,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  estornoDe,
  lancarUm,
  saldoDe,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { mensagemDaChecagem } from '../../../infra/sqlstate/violacao-de-checagem.js';
import { assinar, banco, encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { cenario } from '../../equipe/__tests__/cenario-de-equipe.js';
import { alterar } from '../../plano-de-contas/__tests__/cenario-de-plano-de-contas.js';
import type { LancamentoDaAvulsa, LancamentoDaTransferencia } from '../services/livro-das-avulsas.service.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const livro = montarLivroDasAvulsas();
const livroDaBaixa = montarLivroDaBaixa();
const categorias = montarCategoriasParaLancamento();
const centros = montarCentrosParaLancamento();
const contas = montarContasParaLancamento();
const DIA = DataDeNegocio.deTexto('2026-12-20');
const FANTASMA = '019b0000-0000-7000-8000-0000000000ff';

const na = async <T>(empresa: EmpresaDoLivro, acao: (tx: Tx) => Promise<T>): Promise<T> =>
  banco.comTenant({ organizacaoId: empresa.organizacaoId, usuarioId: empresa.usuarioId }, acao);

const recusaDe = async (acao: Promise<unknown>): Promise<unknown> =>
  acao.then(
    () => null,
    (erro: unknown) => erro,
  );

function daTransferencia(empresa: EmpresaDoLivro): LancamentoDaTransferencia {
  const {
    organizacaoId,
    usuarioId: criadoPor,
    contaId: contaOrigemId,
    outraContaId: contaDestinoId,
  } = empresa;
  const dados = { contaOrigemId, contaDestinoId, valor: Dinheiro.deTexto('1500.00'), data: DIA };
  return {
    organizacaoId,
    criadoPor,
    descricao: 'Transferência entre contas',
    transferencia: Transferencia.entre(dados, DIA),
    chaves: { saida: novoUuidV7(), entrada: novoUuidV7() },
  };
}

function daAvulsa(empresa: EmpresaDoLivro, dados: Partial<LancamentoDaAvulsa> = {}): LancamentoDaAvulsa {
  const comum = { contaId: empresa.contaId, valor: Dinheiro.deTexto('10.90'), data: DIA };
  return {
    organizacaoId: empresa.organizacaoId,
    criadoPor: empresa.usuarioId,
    descricao: 'Tarifa de TED',
    chaveIdempotencia: novoUuidV7(),
    movimentacao: Avulsa.lancar({ ...comum, tipo: 'tarifa' }, DIA).movimentacao,
    origem: 'manual',
    categoriaId: empresa.categoriaId,
    centroDeCustoId: null,
    ...dados,
  };
}

describe('transferência', () => {
  it('grava as duas pernas com o mesmo par, e ele volta com a saída primeiro', async () => {
    const empresa = await criarEmpresaDoLivro();
    const { organizacaoId } = empresa;
    const lancamento = daTransferencia(empresa);
    const { parId, saidaId, entradaId } = await na(empresa, async (tx) => {
      const lancada = await livro.lancarTransferencia(tx, lancamento);
      await livro.conferirFechamento(tx);
      return lancada;
    });
    expect([await saldoDe(empresa.contaId), await saldoDe(empresa.outraContaId)]).toEqual([
      '-1500.00',
      '1500.00',
    ]);
    const par = await na(empresa, async (tx) => livro.buscarPar(tx, { organizacaoId, parId }));
    const comum = { tipo: 'transferencia', parId, estornoId: null, alocacoes: [] };
    expect(par).toMatchObject([
      { ...comum, id: saidaId, sentido: 'saida', contaId: empresa.contaId },
      { ...comum, id: entradaId, sentido: 'entrada', contaId: empresa.outraContaId },
    ]);
    const chave = { organizacaoId, chaveIdempotencia: lancamento.chaves.entrada };
    expect(await na(empresa, async (tx) => livro.buscarPorChave(tx, chave))).toEqual(par[1]);
    const dela = { organizacaoId, movimentacaoId: saidaId };
    expect(await na(empresa, async (tx) => livro.classificacoesDe(tx, dela))).toEqual([]);
  });

  it('o estorno de uma perna só é barrado já no fechamento; o par de outra empresa não é lido', async () => {
    const [empresa, outra] = [await criarEmpresaDoLivro(), await criarEmpresaDoLivro()];
    const { organizacaoId, usuarioId: criadoPor, contaId } = empresa;
    const { parId, saidaId } = await na(empresa, async (tx) =>
      livro.lancarTransferencia(tx, daTransferencia(empresa)),
    );
    let fechando = false;
    const soUma = na(empresa, async (tx) => {
      await livroDaBaixa.lancarEstorno(tx, {
        organizacaoId,
        criadoPor,
        contaId,
        chaveIdempotencia: novoUuidV7(),
        estornoDeId: saidaId,
        pessoaId: null,
        parId: novoUuidV7(),
        sentido: 'entrada',
        valor: Dinheiro.deTexto('1500.00'),
        dataEfetiva: DIA,
        descricao: 'Estorno',
      });
      fechando = true;
      await livroDaBaixa.conferirFechamento(tx);
      throw new Error('passou do fechamento');
    });
    expect(mensagemDaChecagem(await recusaDe(soUma))).toContain('o par é uma saída e uma entrada');
    expect(fechando).toBe(true);
    const alheio = na(outra, async (tx) =>
      livro.buscarPar(tx, { organizacaoId: outra.organizacaoId, parId }),
    );
    await expect(alheio).rejects.toThrow('sem as duas pernas');
  });
});

describe('tarifa, rendimento e ajuste', () => {
  it('cada tipo grava a linha e a classificação do valor inteiro, com ou sem centro', async () => {
    const empresa = await criarEmpresaDoLivro();
    const { organizacaoId, contaId, categoriaId } = empresa;
    const centro = await inserirCentro({ organizacaoId });
    const comum = { contaId, valor: Dinheiro.deTexto('10.90'), data: DIA };
    const casos: readonly (readonly [DadosDaAvulsa, string | null, string])[] = [
      [{ ...comum, tipo: 'tarifa' }, centro, '-10.90'],
      [{ ...comum, tipo: 'rendimento' }, null, '0.00'],
      [{ ...comum, tipo: 'ajuste_saldo', sentido: 'saida' }, null, '-10.90'],
      [{ ...comum, tipo: 'ajuste_saldo', sentido: 'entrada' }, centro, '0.00'],
    ];
    for (const [dados, centroDeCustoId, saldo] of casos) {
      const { movimentacao } = Avulsa.lancar(dados, DIA);
      const lancamento = daAvulsa(empresa, { movimentacao, centroDeCustoId });
      const [gravada, classificacoes] = await na(empresa, async (tx) => {
        const movimentacaoId = await livro.lancar(tx, lancamento);
        await livro.conferirFechamento(tx);
        return [
          await livro.buscarPorChave(tx, lancamento),
          await livro.classificacoesDe(tx, { organizacaoId, movimentacaoId }),
        ];
      });
      const { tipo, sentido } = movimentacao;
      expect(gravada).toMatchObject({ tipo, sentido, contaId, parId: null, descricao: 'Tarifa de TED' });
      const { valor } = comum;
      expect(classificacoes).toEqual([{ componente: 'valor', categoriaId, centroDeCustoId, valor }]);
      expect(await saldoDe(contaId)).toBe(saldo);
    }
  });
});

describe('as referências de um lançamento', () => {
  it('categoria: de outra empresa, inativa, sintética e de natureza errada, nesta ordem', async () => {
    const [empresa, outra] = [await criarEmpresaDoLivro(), await criarEmpresaDoLivro()];
    const { organizacaoId } = empresa;
    const daEmpresa = { organizacaoId, natureza: 'despesa' };
    const casos: readonly (readonly [string, string, object])[] = [
      [outra.categoriaId, 'categoria_inexistente', {}],
      [FANTASMA, 'categoria_inexistente', {}],
      [await inserirCategoria({ ...daEmpresa, ativo: false }), 'categoria_inativa', {}],
      [await inserirCategoria(daEmpresa), 'categoria_sintetica', {}],
      [
        await inserirAnalitica(daEmpresa),
        'categoria_natureza_incompativel',
        { naturezaExigida: 'financeira' },
      ],
    ];
    const travar = async (categoriaId: string, naturezaExigida: CodigoDeNatureza): Promise<void> =>
      na(empresa, async (tx) => categorias.travar(tx, { organizacaoId, categoriaId, naturezaExigida }));
    for (const [id, codigo, extra] of casos) {
      const recusa = { status: 422, codigo, detalhes: { categoriaIds: [id], ...extra } };
      expect(await recusaDe(travar(id, 'financeira'))).toMatchObject(recusa);
    }
    const financeira = await inserirAnalitica({ organizacaoId, natureza: 'financeira' });
    await travar(financeira, 'financeira');
  });

  it('centro de custo: de outra empresa e inativo', async () => {
    const [empresa, outra] = [await criarEmpresaDoLivro(), await criarEmpresaDoLivro()];
    const { organizacaoId } = empresa;
    const travar = async (centroDeCustoId: string): Promise<void> =>
      na(empresa, async (tx) => centros.travar(tx, { organizacaoId, centroDeCustoId }));
    const alheio = await inserirCentro({ organizacaoId: outra.organizacaoId });
    const inativo = await inserirCentro({ organizacaoId, ativo: false });
    for (const [id, codigo] of [
      [alheio, 'centro_custo_inexistente'],
      [inativo, 'centro_custo_inativo'],
    ] as const) {
      const recusa = { status: 422, codigo, detalhes: { centroDeCustoIds: [id] } };
      expect(await recusaDe(travar(id))).toMatchObject(recusa);
    }
    await travar(await inserirCentro({ organizacaoId }));
  });

  it('contas: a recusa diz qual, na ordem do pedido e não na das travas', async () => {
    const [empresa, outra] = [await criarEmpresaDoLivro(), await criarEmpresaDoLivro()];
    const { organizacaoId, contaId: a, outraContaId: b } = empresa;
    const travar = async (contaIds: readonly string[], data = DIA): Promise<unknown> =>
      recusaDe(na(empresa, async (tx) => contas.travarVarias(tx, { organizacaoId, contaIds, data })));
    expect(await travar([a, b])).toBeNull();
    const alheia = { codigo: 'conta_inexistente', detalhes: { contaId: outra.contaId } };
    expect(await travar([a, outra.contaId])).toMatchObject(alheia);
    await dono.query(`update contas_financeiras set data_saldo_inicial = '2026-12-10' where id = $1`, [b]);
    const semCorte = { contaId: b, dataSaldoInicial: '2026-12-10' };
    const antes = await travar([a, b], DataDeNegocio.deTexto('2026-12-05'));
    expect(antes).toMatchObject({ codigo: 'movimentacao_antes_do_corte', detalhes: semCorte });
    await dono.query('update contas_financeiras set ativo = false where id = any($1)', [[a, b]]);
    for (const [primeira, segunda] of [
      [a, b],
      [b, a],
    ] as const) {
      const inativa = { status: 422, codigo: 'conta_inativa', detalhes: { contaId: primeira } };
      expect(await travar([primeira, segunda])).toMatchObject(inativa);
    }
  });

  it('módulo: contratado passa; sem assinatura → 403 modulo_inativo', async () => {
    const empresa = await criarEmpresaDoLivro();
    const { organizacaoId } = empresa;
    const modulos = montarModulosDaEmpresa({ banco });
    const exigir = async (): Promise<unknown> =>
      recusaDe(na(empresa, async (tx) => modulos.exigirContratado(tx, organizacaoId, 'bancario')));
    const recusa = { status: 403, codigo: 'modulo_inativo', detalhes: { modulo: 'bancario' } };
    expect(await exigir()).toMatchObject(recusa);
    await assinar({ organizacaoId }, { modulos: ['bancario'] });
    expect(await exigir()).toBeNull();
  });
});

describe('23 (D56): a natureza da categoria lançada', () => {
  it('PATCH espera quem lança e é recusado, mesmo com a tarifa estornada; a linha da DRE, não', async () => {
    const app = novaApp();
    const { empresa: organizacaoId, ator, sessao } = await cenario(app);
    const base = await criarEmpresaDoLivro();
    const contaId = await inserirConta({ organizacaoId });
    const categoriaId = await inserirAnalitica({ organizacaoId, natureza: 'financeira' });
    const { usuarioId } = ator;
    const empresa = { ...base, organizacaoId, usuarioId, categoriaId, contaId };
    const mudar = async (corpo: object): ReturnType<typeof alterar> =>
      alterar(app, sessao, { caminho: `/categorias/${categoriaId}`, corpo: { versao: 1, ...corpo } });

    const { id, resposta } = await na(empresa, async (tx) => {
      await categorias.travar(tx, { organizacaoId, categoriaId, naturezaExigida: 'financeira' });
      const [{ pid } = { pid: 0 }] = await tx.$queryRaw<{ pid: number }[]>`select pg_backend_pid() as pid`;
      const pedido = mudar({ natureza: 'despesa' });
      await esperarQuemEspera(pid);
      return { id: await livro.lancar(tx, daAvulsa(empresa)), resposta: pedido };
    }).then(async (lancada) => ({ ...lancada, resposta: await lancada.resposta }));
    expect([resposta.status, erroDe(resposta).codigo]).toEqual([422, 'categoria_em_uso']);

    await lancarUm(empresa, estornoDe({ id, contaId, valor: '10.90' }, { data: '2026-12-21' }));
    const depois = await mudar({ natureza: 'despesa' });
    expect([depois.status, erroDe(depois).codigo]).toEqual([422, 'categoria_em_uso']);
    const { rows: linhas } = await dono.query<{ id: string }>(
      `insert into linhas_dre select (jsonb_populate_record(l, jsonb_build_object('id', gen_random_uuid(),
         'codigo', 'outra', 'ordem', 9999))).* from linhas_dre l
        where l.id = (select linha_dre_id from categorias where id = $1) returning id`,
      [categoriaId],
    );
    expect((await mudar({ linhaDreId: linhas[0]?.id })).status).toBe(200);
  });
});
