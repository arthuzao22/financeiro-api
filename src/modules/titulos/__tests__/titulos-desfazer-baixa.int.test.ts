// S6.7b · desfazer a movimentação em todos os títulos dela, pelos gatilhos reais (D83 c, d; cenários 3, 4 e
// 14). Aqui o teste faz o que o service da S6.7c fará: travas → estorno no livro → `desfazer` → fechamento.
import { afterAll, describe, expect, it } from 'vitest';
import { montarLivroDaBaixa } from '../../../composicao/movimentacoes.js';
import { montarTituloSobBaixa } from '../../../composicao/titulos.js';
import { Estorno } from '../../../domain/baixas/estorno.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { Tx } from '../../../infra/db/banco.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  cancelarTitulo,
  completoDa,
  levarTituloA,
  type TituloCompleto,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import {
  criarEmpresaDoLivro,
  type EmpresaDoLivro,
  lancarUm,
  saldoDe,
} from '../../../infra/db/__tests__/cenario-do-livro.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { banco, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import type { BaixasDesfeitas } from '../services/titulo-sob-baixa.service.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const livro = montarLivroDaBaixa();
const titulos = montarTituloSobBaixa();
const APROVADO_EM = '2026-12-05T12:00:00.000Z';

/** Um título a pagar com uma parcela de cada valor. */
async function tituloDe(empresa: EmpresaDoLivro, ...valores: string[]): Promise<TituloCompleto> {
  const valorTotal = valores.reduce((total, valor) => total + Number(valor), 0).toFixed(2);
  return completoDa(empresa, { valorTotal, parcelas: valores.map((valor) => ({ valor })) });
}

/** Parcela e quanto se paga dela. */
type Pago = readonly [parcelaId: string | undefined, principal: string];

async function pagar(empresa: EmpresaDoLivro, ...pagos: Pago[]): Promise<string> {
  const alocacoes = pagos.map(([parcelaId = '', principal]) => ({ parcelaId, principal }));
  const valor = pagos.reduce((total, [, principal]) => total + Number(principal), 0).toFixed(2);
  return lancarUm(empresa, { tipo: 'pagamento', valor, alocacoes });
}

type Mudanca = (desfeitas: BaixasDesfeitas) => BaixasDesfeitas;

/** Trava tudo e calcula o que cada parcela devolve. */
async function preparar(tx: Tx, empresa: EmpresaDoLivro, id: string): Promise<BaixasDesfeitas> {
  const { organizacaoId, usuarioId } = empresa;
  const alocacoes = (await livro.buscarPorId(tx, { organizacaoId, id }))?.alocacoes ?? [];
  const parcelaIds = alocacoes.map(({ parcelaId }) => parcelaId);
  const donos = await titulos.titulosDasParcelas(tx, { organizacaoId, ids: parcelaIds });
  const chaves = { organizacaoId, ids: [...new Set(donos.values())] };
  const travados = await titulos.travarVarios(tx, chaves);
  const travadas = [...(await titulos.travarParcelas(tx, chaves)).values()].flat();
  const parcelas = alocacoes.flatMap(({ parcelaId, principal }) =>
    travadas
      .filter((parcela) => parcela.id === parcelaId)
      .map((parcela) => ({ parcela, reaberta: Estorno.reabrir(parcela, principal) })),
  );
  const vinculo = { usuarioId, organizacaoId, papel: 'financeiro' } as const;
  const ator = Ator.doVinculo(vinculo, ModulosAtivos.semAssinatura());
  return { ator, origem: { ip: null, userAgent: null, requestId: 'req' }, titulos: travados, parcelas };
}

async function lancarEstorno(tx: Tx, empresa: EmpresaDoLivro, id: string): Promise<void> {
  const { organizacaoId, usuarioId: criadoPor } = empresa;
  const original = await livro.buscarPorId(tx, { organizacaoId, id });
  if (original === null) throw new Error('movimentação do cenário não existe');
  const { dataEfetiva: data, pessoaId } = original;
  const comum = { organizacaoId, criadoPor, estornoDeId: id, pessoaId, descricao: 'Estorno' };
  for (const movimentacao of Estorno.de([original], { data, hoje: data }).movimentacoes) {
    await livro.lancarEstorno(tx, { ...movimentacao, ...comum, chaveIdempotencia: novoUuidV7() });
  }
}

async function desfazer(empresa: EmpresaDoLivro, id: string, mudar: Mudanca = (d) => d): Promise<void> {
  await banco.comTenant(empresa, async (tx) => {
    const desfeitas = await preparar(tx, empresa, id);
    await lancarEstorno(tx, empresa, id);
    await titulos.desfazer(tx, mudar(desfeitas));
    await livro.conferirFechamento(tx);
  });
}

interface Retrato {
  readonly status: string;
  readonly versao: number;
  readonly aprovadoEm: Date | null;
  /** `status baixado versão`, por número. */
  readonly parcelas: readonly string[];
}

async function retratoDe({ id }: TituloCompleto): Promise<Retrato | undefined> {
  const { rows } = await dono.query<Retrato>(
    `select t.status, t.versao, t.aprovado_em as "aprovadoEm",
            (select array_agg(concat_ws(' ', p.status, p.valor_baixado, p.versao) order by p.numero)
               from parcelas p where p.titulo_id = t.id) as parcelas
       from titulos t where t.id = $1`,
    [id],
  );
  return rows[0];
}

/** Ação → quantas vezes foi auditada nas entidades dadas. */
async function auditoriasDe(ids: readonly string[]): Promise<Record<string, number>> {
  const { rows } = await dono.query<{ acao: string; total: number }>(
    `select acao, count(*)::int as total from auditoria_logs where entidade_id = any($1) group by acao`,
    [ids],
  );
  return Object.fromEntries(rows.map(({ acao, total }) => [acao, total]));
}

describe('TituloSobBaixaService.desfazer', () => {
  it('títulos mistos: o liquidado reabre com a aprovação, o aberto só sobe a versão', async () => {
    const empresa = await criarEmpresaDoLivro();
    const liquidado = await tituloDe(empresa, '100.00');
    await levarTituloA(liquidado.id, 'aberto', APROVADO_EM);
    const aberto = await tituloDe(empresa, '40.00', '60.00');
    await pagar(empresa, [aberto.parcelas[1], '5.00']);
    const saldo = await saldoDe(empresa.contaId);
    const [a1, a2] = aberto.parcelas;
    const baixa = await pagar(empresa, [liquidado.parcelas[0], '100.00'], [a1, '40.00'], [a2, '10.00']);
    const [antesDoLiquidado, antesDoAberto] = [await retratoDe(liquidado), await retratoDe(aberto)];
    expect(antesDoLiquidado).toMatchObject({ status: 'liquidado', aprovadoEm: new Date(APROVADO_EM) });
    expect(antesDoAberto?.parcelas).toEqual(['liquidada 40.00 2', 'parcial 15.00 3']);

    await desfazer(empresa, baixa);

    expect(await retratoDe(liquidado)).toEqual({
      status: 'aberto',
      versao: (antesDoLiquidado?.versao ?? 0) + 1,
      aprovadoEm: new Date(APROVADO_EM),
      parcelas: ['aberta 0.00 3'],
    });
    expect(await retratoDe(aberto)).toEqual({
      status: 'aberto',
      versao: (antesDoAberto?.versao ?? 0) + 1,
      aprovadoEm: null,
      parcelas: ['aberta 0.00 3', 'parcial 5.00 4'],
    });
    expect(await saldoDe(empresa.contaId)).toBe(saldo);
    const todos = [liquidado, aberto].flatMap(({ id, parcelas }) => [id, ...parcelas]);
    expect(await auditoriasDe(todos)).toEqual({
      'titulo.reabrir': 1,
      'parcela.estornar_para_aberta': 2,
      'parcela.estornar_para_parcial': 1,
    });
  });

  it('14: três parcelas do mesmo título, liquidado ou não: a versão sobe 1', async () => {
    const empresa = await criarEmpresaDoLivro();
    const valores = ['33.33', '33.33', '33.34'];
    for (const outras of [[], ['50.00']]) {
      const titulo = await tituloDe(empresa, ...valores, ...outras);
      const pagos = valores.map((valor, i): Pago => [titulo.parcelas[i], valor]);
      const baixa = await pagar(empresa, ...pagos);
      const antes = await retratoDe(titulo);
      expect(antes?.status).toBe(outras.length === 0 ? 'liquidado' : 'aberto');
      await desfazer(empresa, baixa);
      const depois = await retratoDe(titulo);
      expect(depois).toMatchObject({ status: 'aberto', versao: (antes?.versao ?? 0) + 1 });
      expect(depois?.parcelas.slice(0, 3)).toEqual(Array(3).fill('aberta 0.00 3'));
    }
  });

  it('3 e 4: a 1ª de duas baixas reabre o título e deixa a parcela parcial; a 2ª zera', async () => {
    const empresa = await criarEmpresaDoLivro();
    const titulo = await tituloDe(empresa, '1000.00');
    const [parcela] = titulo.parcelas;
    const primeira = await pagar(empresa, [parcela, '400.00']);
    const segunda = await pagar(empresa, [parcela, '600.00']);
    const { versao = 0 } = (await retratoDe(titulo)) ?? {};
    await desfazer(empresa, primeira);
    const meio = { status: 'aberto', versao: versao + 1, parcelas: ['parcial 600.00 4'] };
    expect(await retratoDe(titulo)).toMatchObject(meio);
    await desfazer(empresa, segunda);
    const fim = { status: 'aberto', versao: versao + 2, parcelas: ['aberta 0.00 5'] };
    expect(await retratoDe(titulo)).toMatchObject(fim);
  });

  it.each<[string, Mudanca]>([
    ['do liquidado', (d) => ({ ...d, titulos: d.titulos.map((t) => velha(t, 'liquidado')) })],
    ['do aberto', (d) => ({ ...d, titulos: d.titulos.map((t) => velha(t, 'aberto')) })],
    ['de título repetido', (d) => ({ ...d, titulos: [...d.titulos, ...d.titulos] })],
    [
      'da parcela',
      (d) => ({
        ...d,
        parcelas: d.parcelas.map(({ parcela, reaberta }) => ({
          reaberta,
          parcela: { ...parcela, versao: parcela.versao - 1 },
        })),
      }),
    ],
  ])('versão velha %s → 409 estado_alterado, e nada fica', async (_caso, mudar) => {
    const empresa = await criarEmpresaDoLivro();
    const [um, dois] = [await tituloDe(empresa, '100.00'), await tituloDe(empresa, '100.00')];
    const baixa = await pagar(empresa, [um.parcelas[0], '100.00'], [dois.parcelas[0], '30.00']);
    const estado = async (): Promise<unknown> => [
      await retratoDe(um),
      await retratoDe(dois),
      await saldoDe(empresa.contaId),
    ];
    const antes = await estado();
    const erro = { status: 409, codigo: 'estado_alterado' };
    await expect(desfazer(empresa, baixa, mudar)).rejects.toMatchObject(erro);
    expect(await estado()).toEqual(antes);
  });
});

/** O título uma versão atrás, se está no estado dado. */
function velha<T extends { readonly status: string; readonly versao: number }>(titulo: T, status: string): T {
  return titulo.status === status ? { ...titulo, versao: titulo.versao - 1 } : titulo;
}

describe('TituloSobBaixaService.situacoesDasParcelas', () => {
  it('por id, canceladas inclusive; a de outra empresa não vem, nem sem o RLS', async () => {
    const [empresa, outra] = [await criarEmpresaDoLivro(), await criarEmpresaDoLivro()];
    const cancelado = await tituloDe(empresa, '100.00');
    await cancelarTitulo(cancelado.id);
    const pago = await tituloDe(empresa, '80.00');
    await pagar(empresa, [pago.parcelas[0], '30.00']);
    const { organizacaoId } = empresa;
    const chaves = { organizacaoId, ids: [...pago.parcelas, outra.aPagar, ...cancelado.parcelas] };
    const ler = async (tx: Tx): Promise<unknown> =>
      JSON.parse(JSON.stringify(await titulos.situacoesDasParcelas(tx, chaves)));
    const esperadas = [
      { id: cancelado.parcelas[0], tituloId: cancelado.id, status: 'cancelada', valor: '100.00' },
      { id: pago.parcelas[0], tituloId: pago.id, status: 'parcial', valor: '80.00' },
    ].map((parcela) => ({ ...parcela, valorBaixado: parcela.status === 'parcial' ? '30.00' : '0.00' }));
    const porId = esperadas.sort((a, b) => ((a.id ?? '') < (b.id ?? '') ? -1 : 1));
    expect(await banco.comTenant(empresa, ler)).toEqual(porId);
    expect(await banco.comSistema(ler)).toEqual(porId);
  });
});
