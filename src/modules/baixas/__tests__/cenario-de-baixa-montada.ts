// A baixa montada com as peças da S6.4a, na ordem do service da S6.4b: título → parcelas → categorias → conta;
// depois livro → parcela → título → conferência antecipada.
import type { Logger } from '../../../infra/logger.js';
import { Baixa } from '../../../domain/baixas/baixa.js';
import { encargosAClassificar } from '../../../domain/baixas/funcoes-dos-encargos.js';
import {
  FUNCOES_DE_CATEGORIA,
  naturezaExigidaPela,
} from '../../../domain/plano-de-contas/funcao-da-categoria.js';
import { maquinaDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import { maquinaDoTitulo, type TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { montarExecutorDeTransicao } from '../../../composicao/transicoes.js';
import { dono, inserirAnalitica, inserirConta } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  completoDa,
  criarEmpresaDeTitulos,
  type EmpresaDeTitulos,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import type { Tx } from '../../../infra/db/banco.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { banco } from '../../auth/__tests__/cenario-de-auth.js';
import { ContasRepository } from '../../contas-financeiras/repositories/contas.repository.js';
import { AlocacoesRepository } from '../../movimentacoes/repositories/alocacoes.repository.js';
import {
  ClassificacoesRepository,
  type ClassificacaoDoEncargo,
} from '../../movimentacoes/repositories/classificacoes.repository.js';
import { FechamentoDaBaixaRepository } from '../../movimentacoes/repositories/fechamento-da-baixa.repository.js';
import { MovimentacoesRepository } from '../../movimentacoes/repositories/movimentacoes.repository.js';
import { CategoriasPorFuncaoRepository } from '../../plano-de-contas/repositories/categorias-por-funcao.repository.js';
import { CategoriasPorFuncaoService } from '../../plano-de-contas/services/categorias-por-funcao.service.js';
import {
  TituloParaBaixaRepository,
  type ParcelaParaBaixa,
  type TituloParaBaixa,
} from '../../titulos/repositories/titulo-para-baixa.repository.js';
import {
  REPETIDOS_DO_LIVRO,
  traduzindoRecusasDoLivro,
} from '../../movimentacoes/services/recusas-do-livro.js';

const titulos = new TituloParaBaixaRepository();
const categorias = new CategoriasPorFuncaoService(new CategoriasPorFuncaoRepository());
const contas = new ContasRepository();
const livro = new MovimentacoesRepository();
const alocacoes = new AlocacoesRepository();
const classificacoes = new ClassificacoesRepository();
const fechamento = new FechamentoDaBaixaRepository();
const executor = montarExecutorDeTransicao();

export interface CenaDaBaixa extends EmpresaDeTitulos {
  readonly tipo: TipoDoTitulo;
  readonly tituloId: string;
  readonly parcelaId: string;
}

/** As dos encargos estão entre elas; as patrimoniais (intragrupo) não têm linha da DRE. */
const FUNCOES_FINANCEIRAS = FUNCOES_DE_CATEGORIA.filter(
  (funcao) => naturezaExigidaPela(funcao) === 'financeira',
);

/** Parcela de R$ 1.000,00 para 01/03/2027, 2% e 1% ao mês; conta com R$ 10.000,00; uma categoria por função financeira. */
export async function cenaDaBaixa(tipo: TipoDoTitulo = 'pagar'): Promise<CenaDaBaixa> {
  const base = await criarEmpresaDeTitulos();
  const { organizacaoId } = base;
  const contaId = await inserirConta({ organizacaoId, saldoInicial: '10000.00', saldoAtual: '10000.00' });
  for (const funcao of FUNCOES_FINANCEIRAS) {
    const id = await inserirAnalitica({ organizacaoId, natureza: 'financeira' });
    await dono.query('update categorias set funcao = $2 where id = $1', [id, funcao]);
  }
  const { id: tituloId, parcelas } = await completoDa(base, {
    tipo,
    valorTotal: '1000.00',
    parcelas: [{ valor: '1000.00', vencimento: '2027-03-01', multaPct: '2', jurosMesPct: '1' }],
  });
  return { ...base, tipo, contaId, tituloId, parcelaId: parcelas[0] ?? '' };
}

export interface PedidoDaBaixa {
  readonly data: string;
  readonly pago: bigint;
  readonly multa?: bigint;
  readonly juros?: bigint;
  readonly desconto?: bigint;
  readonly chave?: string;
  /** Defeito de propósito: grava o livro e não sobe `valor_baixado`. */
  readonly semParcela?: boolean;
}

interface EmCurso {
  readonly tx: Tx;
  readonly cena: CenaDaBaixa;
  readonly pedido: PedidoDaBaixa;
  readonly baixa: Baixa;
}

/** Como cada tipo de título aparece no livro. */
const NO_LIVRO = {
  pagar: { tipo: 'pagamento', sentido: 'saida' },
  receber: { tipo: 'recebimento', sentido: 'entrada' },
} as const;

function calcular(parcela: ParcelaParaBaixa, pedido: PedidoDaBaixa): Baixa {
  const encargos = {
    multa: Dinheiro.deCentavos(pedido.multa ?? 0n),
    juros: Dinheiro.deCentavos(pedido.juros ?? 0n),
    desconto: Dinheiro.deCentavos(pedido.desconto ?? 0n),
  };
  const pagamento = {
    valorPago: Dinheiro.deCentavos(pedido.pago),
    encargos,
    data: DataDeNegocio.deTexto(pedido.data),
  };
  return Baixa.registrar(parcela, pagamento, DataDeNegocio.deTexto('2027-03-31'));
}

/** Os encargos com a categoria de cada um, já travada. */
async function classificarEncargos({ tx, cena, baixa }: EmCurso): Promise<ClassificacaoDoEncargo[]> {
  const { organizacaoId, tipo } = cena;
  const encargos = encargosAClassificar(tipo, baixa.alocacao);
  const ids = await categorias.travar(tx, { organizacaoId, funcoes: encargos.map(({ funcao }) => funcao) });
  return encargos.map(({ componente, funcao, valor }) => ({
    componente,
    valor,
    categoriaId: ids.get(funcao) ?? '',
  }));
}

async function gravarNoLivro(emCurso: EmCurso): Promise<string> {
  const { tx, cena, pedido, baixa } = emCurso;
  const { organizacaoId, contaId, pessoaId, parcelaId } = cena;
  const id = novoUuidV7();
  const encargos = await classificarEncargos(emCurso);
  await contas.travarVarias(tx, { organizacaoId, ids: [contaId] });
  await livro.inserir(tx, {
    id,
    organizacaoId,
    contaId,
    pessoaId,
    ...NO_LIVRO[cena.tipo],
    valor: baixa.valorPago,
    dataEfetiva: baixa.data,
    descricao: 'Baixa',
    origem: 'manual',
    chaveIdempotencia: pedido.chave ?? id,
    criadoPor: cena.usuarioId,
  });
  await alocacoes.inserirLote(tx, {
    organizacaoId,
    movimentacaoId: id,
    alocacoes: [{ parcelaId, ...baixa.alocacao }],
  });
  await classificacoes.inserirLote(tx, { organizacaoId, movimentacaoId: id, classificacoes: encargos });
  return id;
}

const SITUACOES = { parcial: 'baixar_parcial', liquidada: 'liquidar' } as const;

async function mudarStatus({ tx, cena, baixa }: EmCurso, titulo: TituloParaBaixa): Promise<void> {
  const ator = { usuarioId: cena.usuarioId, pode: (): boolean => false };
  const comum = { ator, origem: 'sistema' } as const;
  const { situacao } = baixa;
  if (situacao === 'aberta') throw new Error('a baixa não deixa a parcela aberta');
  await executor.executar(tx, {
    ...comum,
    maquina: maquinaDaParcela,
    acao: SITUACOES[situacao],
    contexto: null,
    alvo: { tabela: 'parcelas', id: cena.parcelaId },
    campos: { valor_baixado: baixa.valorBaixado.paraDecimal() },
  });
  if (situacao !== 'liquidada') return;
  await executor.executar(tx, {
    ...comum,
    maquina: maquinaDoTitulo,
    acao: 'liquidar',
    contexto: { temBaixas: true },
    alvo: { tabela: 'titulos', id: titulo.id },
    versao: titulo.versao,
  });
}

async function naTransacao(tx: Tx, cena: CenaDaBaixa, pedido: PedidoDaBaixa): Promise<string> {
  const chaves = { organizacaoId: cena.organizacaoId, ids: [cena.tituloId] };
  const [titulo] = await titulos.travarTitulos(tx, chaves);
  const [parcela] = (await titulos.travarParcelas(tx, chaves)).get(cena.tituloId) ?? [];
  if (titulo === undefined || parcela === undefined) throw new Error('título do cenário não encontrado');
  const emCurso = { tx, cena, pedido, baixa: calcular(parcela, pedido) };
  const id = await gravarNoLivro(emCurso);
  if (pedido.semParcela !== true) await mudarStatus(emCurso, titulo);
  await fechamento.conferir(tx);
  return id;
}

/** Registra a baixa como a aplicação (RLS e GRANTs valem), com a tradução das recusas. Devolve o id no livro. */
export async function baixar(
  cena: CenaDaBaixa,
  pedido: PedidoDaBaixa,
  logger: Pick<Logger, 'warn'>,
): Promise<string> {
  const alvo = { tituloIds: [cena.tituloId] };
  return traduzindoRecusasDoLivro({ logger, repetidos: REPETIDOS_DO_LIVRO, alvo }, async () =>
    banco.comTenant(cena, async (tx) => naTransacao(tx, cena, pedido)),
  );
}
