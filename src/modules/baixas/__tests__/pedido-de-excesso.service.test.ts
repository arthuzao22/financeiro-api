// S6.4e3 · os valores do pedido (P1 a P6 do parecer, em centavos) e a ordem das travas, com a conferência, o
// limite e as faixas reais.
import { describe, expect, it } from 'vitest';
import { SEM_FAIXAS, type FaixasDoTitulo } from '../../../domain/aprovacoes/faixas-de-aprovacao.js';
import type { BaixaDaParcela } from '../../../domain/baixas/baixa-da-parcela.js';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { RegraDeEncargos } from '../../../domain/titulos/regra-de-encargos.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { Banco } from '../../../infra/db/banco.js';
import { ErroPermissao } from '../../../shared/errors/index.js';
import type { PedidoNaParcela } from '../../aprovacoes/services/abertura-de-excesso.service.js';
import type { ParcelaParaBaixa, TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';
import { PedidoDeExcessoMapper, type PedidoDeExcessoDto } from '../mappers/pedido-de-excesso.mapper.js';
import { ConferenciaDaBaixa } from '../services/conferencia-da-baixa.js';
import { LimiteDaBaixaService } from '../services/limite-da-baixa.service.js';
import { PedidoDeExcessoService } from '../services/pedido-de-excesso.service.js';
import { RecusaUnica } from '../services/recusa-unica.js';

const centavos = (valor: bigint): Dinheiro => Dinheiro.deCentavos(valor);
const dia = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const ator = Ator.doVinculo(
  { usuarioId: 'caio', organizacaoId: 'empresa', papel: 'financeiro' },
  ModulosAtivos.semAssinatura(),
);
const baixa = (principal: bigint, encargos: bigint, data: string): BaixaDaParcela => ({
  principal: centavos(principal),
  multa: centavos(encargos),
  juros: Dinheiro.zero(),
  data: dia(data),
});

interface Cena {
  readonly valor: bigint;
  readonly multaPct?: string;
  readonly jurosPct?: string;
  /** Parcelas iguais. */
  readonly quantas?: number;
  readonly aprovado: boolean;
  readonly faixas?: FaixasDoTitulo;
  readonly teto?: bigint;
  readonly pagas?: readonly BaixaDaParcela[];
  readonly principal: bigint;
  readonly encargos: bigint;
  readonly data: string;
  readonly perdeuPermissao?: boolean;
  readonly titulo?: Partial<TituloParaBaixa>;
}

/** T1: 100000, multa de 2% e juros de 1% ao mês, vence em 01/03/2027, aprovado. */
const T1 = { valor: 100_000n, multaPct: '2', jurosPct: '1', aprovado: true } as const;
const QUITA_T1 = { ...T1, principal: 100_000n, data: '2027-03-11' } as const;
/** T2: 12 de 10000, sem encargo previsto, próxima faixa em 500000. */
const T2 = {
  valor: 10_000n,
  quantas: 12,
  aprovado: false,
  faixas: { proxima: centavos(500_000n), naFaixa: false },
  principal: 10_000n,
  data: '2027-03-01',
} as const;
const A4 = { ...T1, principal: 60_000n, data: '2027-03-11', pagas: [baixa(40_000n, 1_700n, '2027-03-11')] };
const A6 = { ...T1, principal: 60_000n, data: '2027-03-21', pagas: [baixa(40_000n, 6_000n, '2027-03-11')] };

function parcelasDe({
  valor,
  multaPct = '0',
  jurosPct = '0',
  quantas = 1,
  pagas = [],
}: Cena): ParcelaParaBaixa[] {
  const encargos = RegraDeEncargos.de({
    multa: Percentual.deTexto(multaPct),
    jurosAoMes: Percentual.deTexto(jurosPct),
    desconto: Dinheiro.zero(),
    descontoAte: null,
  });
  const pago = pagas.reduce((total, { principal }) => total.somar(principal), Dinheiro.zero());
  return Array.from({ length: quantas }, (_, i) => ({
    id: `p${String(i + 1)}`,
    status: i === 0 && !pago.ehZero() ? 'parcial' : 'aberta',
    valor: centavos(valor),
    valorBaixado: i === 0 ? pago : Dinheiro.zero(),
    vencimento: dia('2027-03-01'),
    encargos,
    versao: 1,
  }));
}

interface Montada {
  readonly pedir: () => Promise<PedidoDeExcessoDto>;
  readonly passos: readonly string[];
  readonly preparados: readonly PedidoNaParcela[];
}

function montar(cena: Cena): Montada {
  const passos: string[] = [];
  const preparados: PedidoNaParcela[] = [];
  const anotar = async <T>(passo: string, valor: T): Promise<T> => {
    passos.push(passo);
    return Promise.resolve(valor);
  };
  const banco = new Banco('postgresql://inerte:1/nenhum');
  banco.comTenant = async (_ator, trabalho) => trabalho(txInerte());
  const titulos = {
    travar: async () =>
      anotar('título', {
        id: 'titulo',
        tipo: 'pagar',
        status: 'aberto',
        descricao: 'Aluguel',
        pessoaId: 'fornecedor',
        aprovadoEm: cena.aprovado ? new Date('2027-02-20T12:00:00Z') : null,
        versao: 3,
        ...cena.titulo,
      } as const),
    travarParcelas: async () => anotar('parcelas', new Map([['titulo', parcelasDe(cena)]])),
    rateioDo: async () => Promise.resolve([]),
    rateiosDe: async () => Promise.resolve(new Map()),
  };
  const livro = { baixasPorParcela: async () => Promise.resolve(new Map([['p1', cena.pagas ?? []]])) };
  const service = new PedidoDeExcessoService({
    banco,
    titulos,
    livro,
    conferencia: new ConferenciaDaBaixa({
      titulos,
      categorias: {
        travar: async (_tx, { funcoes }) =>
          anotar('categorias', new Map(funcoes.map((funcao) => [funcao, funcao]))),
      },
      contas: { travar: async () => anotar('conta', undefined) },
      recusas: new RecusaUnica(),
    }),
    limite: new LimiteDaBaixaService({
      titulos,
      livro,
      alcada: {
        faixasDeVarios: async () =>
          anotar('módulo e regras', new Map([['titulo', cena.faixas ?? SEM_FAIXAS]])),
      },
      excessos: {
        tetosVigentes: async () =>
          Promise.resolve(new Map(cena.teto === undefined ? [] : [['p1', centavos(cena.teto)]])),
      },
    }),
    aberturas: {
      preparar: async (_tx, pedido) => {
        preparados.push(pedido);
        const alcada = { regra: { id: 'r1', nome: 'Gestor' }, niveis: [], retrato: '{}' };
        return anotar('regra e pendente', { pedido, alcada, pendente: null });
      },
      abrirOuDevolver: async (_tx, { pedido: { valores, parcelaId: id }, alcada: { regra, niveis } }) =>
        anotar('abre', {
          nova: true,
          solicitacao: {
            id: 'nova',
            versao: 1,
            tituloId: 'titulo',
            status: 'pendente',
            motivo: 'excesso_na_baixa',
            abertaEm: new Date('2027-03-20T12:00:00Z'),
            alcada: { regra, niveis, nivelAtual: 1 },
            excesso: {
              ...valores,
              parcela: { id, numero: 1, vencimento: '2027-03-01', valor: centavos(cena.valor) },
              solicitantesIds: ['caio'],
              tetoDerrubadoEm: null,
            },
          },
        }),
    },
    vinculos: {
      exigirDoProprio: async () => {
        await anotar('vínculo', undefined);
        if (cena.perdeuPermissao === true) throw new ErroPermissao();
      },
    },
    fuso: { ler: async () => Promise.resolve('America/Sao_Paulo') },
    mapper: new PedidoDeExcessoMapper(),
    agora: () => new Date('2027-04-20T12:00:00Z'),
  });
  const { principal, encargos, data } = cena;
  const entrada = {
    versao: 3,
    parcelaId: 'p1',
    contaId: 'conta',
    dataEfetiva: dia(data),
    valorPago: centavos(principal + encargos),
    multa: centavos(encargos),
    juros: Dinheiro.zero(),
    desconto: Dinheiro.zero(),
  };
  const origem = { ip: null, userAgent: null, requestId: 'req' };
  return {
    pedir: async () => service.pedir({ ator, tituloId: 'titulo', entrada, origem }),
    passos,
    preparados,
  };
}

const ATE_A_CONTA = ['título', 'parcelas', 'categorias', 'conta'];

describe('PedidoDeExcessoService: previsto / limite / teto / excesso', () => {
  it.each<[string, Cena, readonly [string, string, string, string]]>([
    ['P1', { ...QUITA_T1, encargos: 6_000n }, ['23.33', '43.33', '60.00', '16.67']],
    ['P2 com baixa anterior', { ...A4, encargos: 4_300n }, ['23.33', '43.33', '60.00', '16.67']],
    ['P3 já com teto', { ...QUITA_T1, teto: 6_000n, encargos: 7_000n }, ['23.33', '60.00', '70.00', '10.00']],
    ['P4 teto todo usado', { ...A6, teto: 6_000n, encargos: 1_601n }, ['25.33', '60.00', '76.01', '16.01']],
    ['P5 não aprovado', { ...T2, encargos: 5_000_000n }, ['0.00', '3799.99', '50000.00', '46200.01']],
    [
      'P6 previsto acima do limite',
      {
        ...T2,
        valor: 499_000n,
        quantas: 1,
        multaPct: '2',
        principal: 499_000n,
        encargos: 9_980n,
        data: '2027-03-11',
      },
      ['99.80', '9.99', '99.80', '89.81'],
    ],
  ])('%s', async (_nome, cena, [previsto, limite, teto, excesso]) => {
    const { solicitacao } = await montar(cena).pedir();
    expect(solicitacao).toMatchObject({ previsto, limite, teto, excesso, parcelaId: 'p1' });
  });

  it.each<[string, Cena]>([
    ['no limite', { ...QUITA_T1, encargos: 4_333n }],
    ['no teto', { ...QUITA_T1, teto: 6_000n, encargos: 6_000n }],
    ['exceção do previsto, embora a soma passe', { ...A6, teto: 6_000n, encargos: 1_600n }],
    ['não aprovado, sem encargo', { ...T2, encargos: 0n }],
    ['não aprovado, um centavo antes da faixa', { ...T2, encargos: 379_999n }],
    ['não aprovado, sem regra ou sem módulo', { ...T2, faixas: SEM_FAIXAS, encargos: 5_000_000n }],
  ])('excesso_desnecessario, sem procurar pedido: %s', async (_nome, cena) => {
    const { pedir, passos, preparados } = montar(cena);
    await expect(pedir()).rejects.toMatchObject({ status: 422, codigo: 'excesso_desnecessario' });
    expect(passos.at(-1)).toBe('vínculo');
    expect(preparados).toEqual([]);
  });

  it.each<[string, Partial<TituloParaBaixa>]>([
    ['estado_alterado', { tipo: 'receber', versao: 4 }],
    ['titulo_nao_e_a_pagar', { tipo: 'receber' }],
    ['titulo_nao_e_a_pagar', { tipo: 'receber', status: 'cancelado' }],
    ['transicao_invalida', { status: 'cancelado' }],
  ])('S6.5: versão → tipo → estado; %s com só o título travado', async (codigo, titulo) => {
    const { pedir, passos } = montar({ ...QUITA_T1, encargos: 6_000n, titulo });
    await expect(pedir()).rejects.toMatchObject({ codigo });
    expect(passos).toEqual(['título']);
  });

  it('as travas na ordem global e, na última, o vínculo; o valor do título soma as parcelas', async () => {
    const { pedir, passos, preparados } = montar({ ...T2, encargos: 5_000_000n });
    await pedir();
    expect(passos).toEqual([...ATE_A_CONTA, 'módulo e regras', 'regra e pendente', 'vínculo', 'abre']);
    expect(preparados[0]).toMatchObject({ aprovado: false, titulo: { valorTotal: centavos(120_000n) } });
    expect(preparados[0]?.outras).toHaveLength(11);
  });

  it('perdeu a permissão enquanto esperava → 403, antes de excesso_desnecessario e sem abrir', async () => {
    const semNada = montar({ ...QUITA_T1, encargos: 0n, perdeuPermissao: true });
    await expect(semNada.pedir()).rejects.toMatchObject({ status: 403 });
    const comExcesso = montar({ ...QUITA_T1, encargos: 6_000n, perdeuPermissao: true });
    await expect(comExcesso.pedir()).rejects.toMatchObject({ status: 403 });
    expect(comExcesso.passos).not.toContain('abre');
  });
});
