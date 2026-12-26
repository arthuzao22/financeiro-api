// O núcleo da baixa com a fachada de várias parcelas (a rota é a S6.6c). `montarNucleo`: conferência, limite,
// gravação e recusas reais, com títulos, livro e aprovações em memória. Valores em centavos.
import { z } from 'zod';
import type { FaixasDoTitulo } from '../../../domain/aprovacoes/faixas-de-aprovacao.js';
import { SEM_FAIXAS } from '../../../domain/aprovacoes/faixas-de-aprovacao.js';
import type { BaixaDaParcela } from '../../../domain/baixas/baixa-da-parcela.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { RegraDeEncargos } from '../../../domain/titulos/regra-de-encargos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import type { RegistroDeAuditoria } from '../../../infra/auditoria/auditor.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { AppError, type DetalhesErro } from '../../../shared/errors/index.js';
import type { LancamentoDaBaixa } from '../../movimentacoes/services/livro-da-baixa.service.js';
import type {
  BaixasNoTitulo,
  ParcelaParaBaixa,
  TituloParaBaixa,
} from '../../titulos/services/titulo-sob-baixa.service.js';
import { ComprovanteDoPedido } from '../services/comprovante-do-pedido.js';
import { ConferenciaDaBaixa } from '../services/conferencia-da-baixa.js';
import type { BaixasGravadas, FachadaDaBaixa } from '../services/fachada-da-baixa.js';
import { GravacaoDaBaixa } from '../services/gravacao-da-baixa.js';
import { LimiteDaBaixaService } from '../services/limite-da-baixa.service.js';
import { NucleoDaBaixa } from '../services/nucleo-da-baixa.js';
import { OPERACAO_DE_VARIAS_PARCELAS } from '../services/fachada-de-varias-parcelas.js';
import type { PedidoDeBaixas, TituloDoPedido } from '../services/pedido-de-baixas.js';
import { RecusasJuntas } from '../services/recusas-juntas.js';

export const centavos = (valor: bigint): Dinheiro => Dinheiro.deCentavos(valor);
export const dia = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
export const ORIGEM = { ip: null, userAgent: null, requestId: 'req' };

/** O que a rota de várias parcelas dará (D82 i): aqui a resposta é o que o núcleo gravou. */
export const FACHADA_DE_VARIAS: FachadaDaBaixa<null, BaixasGravadas> = {
  operacao: OPERACAO_DE_VARIAS_PARCELAS,
  transacao: { timeoutMs: 15_000 },
  recusas: new RecusasJuntas(),
  descricaoPadrao: ({ pedido }) => {
    const parcelas = pedido.titulos.flatMap((titulo) => titulo.parcelas);
    return `Baixa múltipla (${String(parcelas.length)} parcelas)`;
  },
  reler: async () => Promise.resolve(null),
  paraDto: (gravadas) => gravadas,
};

/** Quanto se paga de uma parcela: o valor pago sai da conta principal + multa + juros − desconto. */
export interface Pagamento {
  readonly titulo: string;
  readonly parcela: string;
  readonly principal: bigint;
  readonly multa?: bigint;
  readonly juros?: bigint;
  readonly desconto?: bigint;
  /** A que o cliente leu (padrão: 1). */
  readonly versao?: number;
}

/** Os títulos na ordem em que aparecem, cada um com as parcelas na ordem dada. */
export function titulosDoPedido(pagamentos: readonly Pagamento[]): TituloDoPedido[] {
  const ids = [...new Set(pagamentos.map(({ titulo }) => titulo))];
  return ids.map((tituloId) => {
    const doTitulo = pagamentos.filter(({ titulo }) => titulo === tituloId);
    return {
      tituloId,
      versao: doTitulo[0]?.versao ?? 1,
      parcelas: doTitulo.map(({ parcela, principal, multa = 0n, juros = 0n, desconto = 0n }) => ({
        parcelaId: parcela,
        valorPago: centavos(principal + multa + juros - desconto),
        multa: centavos(multa),
        juros: centavos(juros),
        desconto: centavos(desconto),
      })),
    };
  });
}

/** Todas as ordens de uma lista. */
export function ordensDe<T>(itens: readonly T[]): T[][] {
  if (itens.length <= 1) return [[...itens]];
  return itens.flatMap((primeiro, i) =>
    ordensDe(itens.filter((_, j) => j !== i)).map((resto) => [primeiro, ...resto]),
  );
}

/** A recusa de negócio, ou `null` se passou. Outro erro (impasse, defeito) sobe. */
export async function recusaDe(acao: Promise<unknown>): Promise<AppError | null> {
  try {
    await acao;
    return null;
  } catch (erro) {
    if (erro instanceof AppError) return erro;
    throw erro;
  }
}

const Recusados = z.array(z.record(z.string(), z.unknown()));

/** `detalhes.recusados` do 422 `lote_recusado`; outro erro vira lista vazia. */
export function recusadosEm(erro: AppError | null): readonly DetalhesErro[] {
  return erro?.codigo === 'lote_recusado' ? Recusados.parse(erro.detalhes.recusados) : [];
}

export interface ParcelaDaCena {
  readonly id: string;
  readonly valor: bigint;
  readonly baixado?: bigint;
  readonly liquidada?: boolean;
  /** Multa das baixas que já estão no livro. */
  readonly multaPaga?: bigint;
  /** Venceu em 01/03/2027, com 2% de multa prevista. */
  readonly vencida?: boolean;
  readonly teto?: bigint;
}

export interface TituloDaCena extends Partial<Omit<TituloParaBaixa, 'aprovadoEm' | 'id'>> {
  readonly id: string;
  readonly aprovado?: boolean;
  readonly parcelas: readonly ParcelaDaCena[];
}

export interface CenaDoNucleo {
  readonly titulos: readonly TituloDaCena[];
  /** Regra de aprovação a partir deste valor; sem ela, a empresa não tem regra. */
  readonly regra?: bigint;
  /** Parcelas com pedido de excesso pendente. */
  readonly comPedido?: readonly string[];
  readonly cadastrosAlterados?: readonly string[];
}

const SEM_ENCARGOS = RegraDeEncargos.de({
  multa: Percentual.deTexto('0'),
  jurosAoMes: Percentual.deTexto('0'),
  desconto: Dinheiro.zero(),
  descontoAte: null,
});

export const ATOR = Ator.doVinculo(
  { usuarioId: 'caio', organizacaoId: 'empresa', papel: 'financeiro' },
  ModulosAtivos.semAssinatura(),
);

function tituloDe({ aprovado = false, parcelas: _parcelas, ...dados }: TituloDaCena): TituloParaBaixa {
  return {
    tipo: 'pagar',
    status: 'aberto',
    descricao: `Título ${dados.id}`,
    pessoaId: 'fornecedor',
    versao: 1,
    ...dados,
    aprovadoEm: aprovado ? new Date('2027-02-20T12:00:00Z') : null,
  };
}

const DOIS_POR_CENTO = RegraDeEncargos.de({
  multa: Percentual.deTexto('2'),
  jurosAoMes: Percentual.deTexto('0'),
  desconto: Dinheiro.zero(),
  descontoAte: null,
});

const EM_DIA = { vencimento: dia('2027-03-10'), encargos: SEM_ENCARGOS };
const VENCIDA = { vencimento: dia('2027-03-01'), encargos: DOIS_POR_CENTO };

function parcelaDe(parcela: ParcelaDaCena): ParcelaParaBaixa {
  const { id, valor, baixado = 0n, liquidada = false, vencida } = parcela;
  const emAberto = baixado > 0n ? 'parcial' : 'aberta';
  return {
    id,
    status: liquidada ? 'liquidada' : emAberto,
    valor: centavos(valor),
    valorBaixado: centavos(liquidada ? valor : baixado),
    ...(vencida === true ? VENCIDA : EM_DIA),
    versao: 1,
  };
}

/** A baixa que já está no livro. */
const pagaCom = (multa: bigint, principal: bigint): BaixaDaParcela => ({
  principal: centavos(principal),
  multa: centavos(multa),
  juros: Dinheiro.zero(),
  data: dia('2027-03-10'),
});

function faixasDe(regra: bigint | undefined, valor: Dinheiro): FaixasDoTitulo {
  if (regra === undefined) return SEM_FAIXAS;
  const proxima = centavos(regra);
  return valor.maiorOuIgual(proxima) ? { proxima: null, naFaixa: true } : { proxima, naFaixa: false };
}

export interface NucleoMontado {
  readonly baixar: (
    pagamentos: readonly Pagamento[],
    mudancas?: Partial<PedidoDeBaixas>,
  ) => Promise<BaixasGravadas>;
  readonly passos: readonly string[];
  readonly lancamentos: readonly LancamentoDaBaixa[];
  readonly aplicadas: readonly BaixasNoTitulo[];
  readonly auditorias: readonly RegistroDeAuditoria[];
  /** Ids dos pedidos de excesso encerrados. */
  readonly encerrados: readonly string[];
}

/** O que cada dublê guarda. */
class Diario {
  readonly passos: string[] = [];
  readonly lancamentos: LancamentoDaBaixa[] = [];
  readonly aplicadas: BaixasNoTitulo[] = [];
  readonly auditorias: RegistroDeAuditoria[] = [];
  readonly encerrados: string[] = [];

  async anotar<T>(passo: string, valor: T): Promise<T> {
    this.passos.push(passo);
    return Promise.resolve(valor);
  }
}

type Conferencia = ConstructorParameters<typeof ConferenciaDaBaixa>[0];

const categorias: Conferencia['categorias'] = {
  travar: async (_tx, { funcoes }) =>
    Promise.resolve(new Map(funcoes.map((funcao) => [funcao, `categoria ${funcao}`]))),
};

function limiteDe({ titulos, regra }: CenaDoNucleo, diario: Diario): LimiteDaBaixaService {
  const parcelas = titulos.flatMap((titulo) => titulo.parcelas);
  const pagas = parcelas.map(
    ({ id, multaPaga, baixado = 1n }) =>
      [id, multaPaga === undefined ? [] : [pagaCom(multaPaga, baixado)]] as const,
  );
  const tetos = parcelas.flatMap(({ id, teto }) =>
    teto === undefined ? [] : [[id, centavos(teto)] as const],
  );
  return new LimiteDaBaixaService({
    titulos: { rateiosDe: async () => Promise.resolve(new Map()) },
    alcada: {
      faixasDeVarios: async (_tx, { titulos: consultados }) => {
        const faixas = [...consultados].map(
          ([id, { valorTotal }]) => [id, faixasDe(regra, valorTotal)] as const,
        );
        return diario.anotar(`regras de ${String(faixas.length)}`, new Map(faixas));
      },
    },
    livro: { baixasPorParcela: async () => diario.anotar('baixas', new Map(pagas)) },
    excessos: { tetosVigentes: async () => diario.anotar('tetos', new Map(tetos)) },
  });
}

export function montarNucleo(cena: CenaDoNucleo): NucleoMontado {
  const diario = new Diario();
  const titulos = {
    travarVarios: async (_tx: unknown, { ids }: { readonly ids: readonly string[] }) =>
      diario.anotar('títulos', cena.titulos.filter(({ id }) => ids.includes(id)).map(tituloDe)),
    travarParcelas: async (_tx: unknown, { ids }: { readonly ids: readonly string[] }) =>
      diario.anotar(
        `parcelas de ${ids.join(' ')}`,
        new Map(cena.titulos.map(({ id, parcelas }) => [id, parcelas.map(parcelaDe)])),
      ),
    cadastrosAlterados: async () => Promise.resolve(new Set(cena.cadastrosAlterados)),
    titulosDasParcelas: async () => Promise.resolve(new Map<string, string>()),
    aplicar: async (_tx: unknown, aplicada: BaixasNoTitulo) =>
      diario.anotar(`aplica ${aplicada.titulo.id}`, void diario.aplicadas.push(aplicada)),
  };
  const livro = {
    buscarPorChave: async () => Promise.resolve(null),
    lancar: async (_tx: unknown, lancamento: LancamentoDaBaixa) => {
      diario.lancamentos.push(lancamento);
      return diario.anotar('lança', 'mov');
    },
    conferirFechamento: async () => Promise.resolve(),
  };
  const excessos: ConstructorParameters<typeof GravacaoDaBaixa>[0]['excessos'] &
    ConstructorParameters<typeof NucleoDaBaixa>[0]['excessos'] = {
    travarPendentes: async (_tx, { parcelaIds }) => {
      const pendentes = (cena.comPedido ?? []).filter((id) => parcelaIds.includes(id));
      return Promise.resolve(pendentes.map((id) => ({ id: `pedido de ${id}`, versao: 1 })));
    },
    encerrar: async (_tx, { pendentes }) =>
      Promise.resolve(void diario.encerrados.push(...pendentes.map(({ id }) => id))),
  };
  const comprovantes = new ComprovanteDoPedido({
    conferir: async () => Promise.resolve(),
    gravar: async () => Promise.resolve(),
    jaLigado: async () => Promise.resolve(false),
  });
  const auditor = {
    registrarLote: async (_tx: unknown, registros: readonly RegistroDeAuditoria[]) =>
      Promise.resolve(void diario.auditorias.push(...registros)),
  };
  const contas = { travar: async () => diario.anotar('conta', undefined) };
  const nucleo = new NucleoDaBaixa({
    banco: { comTenant: async (_ator, trabalho) => trabalho(txInerte()) },
    titulos,
    livro,
    conferencia: new ConferenciaDaBaixa({
      titulos,
      categorias,
      contas,
      recusas: FACHADA_DE_VARIAS.recusas,
    }),
    comprovantes,
    limite: limiteDe(cena, diario),
    excessos,
    vinculos: { exigirDoProprio: async () => diario.anotar('vínculo', undefined) },
    gravacao: new GravacaoDaBaixa({ titulos, livro, comprovantes, excessos, auditor }),
    fuso: { ler: async () => Promise.resolve('America/Sao_Paulo') },
    agora: () => new Date('2027-03-10T15:00:00Z'),
    fachada: FACHADA_DE_VARIAS,
  });
  const base = {
    ator: ATOR,
    origem: ORIGEM,
    chave: 'chave-0001',
    contaId: 'conta',
    dataEfetiva: dia('2027-03-10'),
  };
  return {
    baixar: async (pagamentos, mudancas = {}) =>
      nucleo.registrar({ ...base, titulos: titulosDoPedido(pagamentos), ...mudancas }),
    passos: diario.passos,
    lancamentos: diario.lancamentos,
    aplicadas: diario.aplicadas,
    auditorias: diario.auditorias,
    encerrados: diario.encerrados,
  };
}
