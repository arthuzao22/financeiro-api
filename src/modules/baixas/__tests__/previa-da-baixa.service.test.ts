// S6.5b · a prévia por dentro: a ordem das leituras e das recusas, o "hoje" da empresa e os padrões;
// S6.5b2 · o limite de multa e juros ao pagar: o que é lido e o que aparece.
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
import { AppError } from '../../../shared/errors/index.js';
import type { ParcelaParaBaixa, TituloParaBaixa } from '../../titulos/services/titulo-sob-baixa.service.js';
import { PreviaDaBaixaMapper, type PreviaDaBaixaDto } from '../mappers/previa-da-baixa.mapper.js';
import { LimiteDaBaixaService } from '../services/limite-da-baixa.service.js';
import { PreviaDaBaixaService } from '../services/previa-da-baixa.service.js';
import type { EntradaPreviaDaBaixa } from '../validators/previa-da-baixa.validator.js';

const reais = (texto: string): Dinheiro => Dinheiro.deTexto(texto);
const dia = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);

const ATOR = Ator.doVinculo(
  { usuarioId: 'caio', organizacaoId: 'empresa', papel: 'financeiro' },
  ModulosAtivos.semAssinatura(),
);
const TITULO: TituloParaBaixa = {
  id: 'titulo',
  tipo: 'pagar',
  status: 'aberto',
  descricao: 'Aluguel',
  pessoaId: 'fornecedor',
  aprovadoEm: null,
  versao: 3,
};
const PARCELA: ParcelaParaBaixa = {
  id: 'p1',
  status: 'parcial',
  valor: reais('1000.00'),
  valorBaixado: reais('400.00'),
  vencimento: dia('2027-03-01'),
  encargos: RegraDeEncargos.de({
    multa: Percentual.deTexto('2'),
    jurosAoMes: Percentual.deTexto('1'),
    desconto: Dinheiro.zero(),
    descontoAte: null,
  }),
  versao: 1,
};

interface Cena {
  readonly titulo?: Partial<TituloParaBaixa>;
  readonly parcela?: Partial<ParcelaParaBaixa>;
  /** Outra parcela do título, além da `p1`. */
  readonly outra?: Partial<ParcelaParaBaixa>;
  readonly faixas?: FaixasDoTitulo;
  readonly pagas?: ReadonlyMap<string, readonly BaixaDaParcela[]>;
  readonly teto?: Dinheiro;
}

interface Montada {
  readonly passos: readonly string[];
  readonly calcular: (entrada?: Partial<EntradaPreviaDaBaixa>) => Promise<PreviaDaBaixaDto>;
}

/** O limite de verdade, com as leituras anotadas. */
function limiteDa(cena: Cena, passos: string[]): LimiteDaBaixaService {
  const anotar = async <T>(passo: string, valor: T): Promise<T> => {
    passos.push(passo);
    return Promise.resolve(valor);
  };
  return new LimiteDaBaixaService({
    titulos: { rateiosDe: async () => anotar('rateio', new Map()) },
    alcada: {
      faixasDeVarios: async () => anotar('faixas', new Map([['titulo', cena.faixas ?? SEM_FAIXAS]])),
    },
    livro: { baixasPorParcela: async () => anotar('baixas', cena.pagas ?? new Map()) },
    excessos: {
      tetosVigentes: async () =>
        anotar('tetos', new Map(cena.teto === undefined ? [] : [['p1', cena.teto] as const])),
    },
  });
}

function montar(cena: Cena = {}): Montada {
  const passos: string[] = [];
  const tx = txInerte();
  const service = new PreviaDaBaixaService({
    banco: { comTenant: async (_ator, trabalho) => trabalho(tx) },
    titulos: {
      ler: async () => {
        passos.push('título');
        return Promise.resolve({ ...TITULO, ...cena.titulo });
      },
      lerParcelas: async () => {
        passos.push('parcelas');
        const outras = cena.outra === undefined ? [] : [{ ...PARCELA, id: 'p2', ...cena.outra }];
        return Promise.resolve([{ ...PARCELA, ...cena.parcela }, ...outras]);
      },
      cadastroAlterado: async () => {
        passos.push('cadastro');
        return Promise.resolve(true);
      },
    },
    limite: limiteDa(cena, passos),
    fuso: { ler: async () => Promise.resolve('America/Sao_Paulo') },
    mapper: new PreviaDaBaixaMapper(),
    // 23h30 de 11/03 em São Paulo; em UTC já é dia 12.
    agora: () => new Date('2027-03-12T02:30:00Z'),
  });
  return {
    passos,
    calcular: async (entrada = {}) =>
      service.calcular({ ator: ATOR, tituloId: 'titulo', entrada: { parcelaId: 'p1', ...entrada } }),
  };
}

const DO_LIMITE = ['rateio', 'faixas', 'baixas', 'tetos'];
const APROVADO = { aprovadoEm: new Date('2027-02-20T12:00:00Z') };

describe('PreviaDaBaixaService', () => {
  it('sem data nem principal: hoje no fuso da empresa e o saldo', async () => {
    const { calcular, passos } = montar();
    expect(await calcular()).toEqual({
      versao: 3,
      parcelaId: 'p1',
      dataEfetiva: '2027-03-11',
      saldo: '600.00',
      principal: '600.00',
      multa: '12.00',
      juros: '2.00',
      desconto: '0.00',
      valorPago: '614.00',
      descontoSemJustificativa: null,
      cadastroAlterado: true,
      limite: null,
    });
    expect(passos).toEqual(['título', 'parcelas', ...DO_LIMITE, 'cadastro']);
  });

  /** Cada caso tem também as recusas seguintes: a primeira vence. */
  const tarde = { principal: reais('600.01'), dataEfetiva: dia('2027-03-12') };
  const parcela = { status: 'liquidada' } as const;
  it.each<{
    readonly codigo: string;
    readonly cena?: Cena;
    readonly entrada?: Partial<EntradaPreviaDaBaixa>;
    readonly lidos?: readonly string[];
  }>([
    { codigo: 'aprovacao_pendente', cena: { titulo: { status: 'rejeitado' }, parcela }, lidos: ['título'] },
    { codigo: 'transicao_invalida', cena: { titulo: { status: 'liquidado' }, parcela }, lidos: ['título'] },
    { codigo: 'nao_encontrado', cena: { parcela }, entrada: { ...tarde, parcelaId: 'outra' } },
    { codigo: 'parcela_liquidada', cena: { parcela } },
    { codigo: 'data_efetiva_futura' },
    { codigo: 'baixa_acima_do_saldo', entrada: { principal: reais('600.01') } },
  ])('$codigo', async ({ codigo, cena, entrada = tarde, lidos = ['título', 'parcelas'] }) => {
    const { calcular, passos } = montar(cena);
    const erro = await calcular(entrada).catch((lancado: unknown) => lancado);
    expect(erro).toBeInstanceOf(AppError);
    expect(erro).toMatchObject({ codigo });
    expect(passos).toEqual(lidos);
  });
});

describe('o limite na prévia (S6.5b2)', () => {
  const proxima = (texto: string): FaixasDoTitulo => ({ proxima: reais(texto), naFaixa: false });

  it('a receber: null, sem ler nada do limite', async () => {
    const { calcular, passos } = montar({ titulo: { tipo: 'receber' }, faixas: proxima('1000.01') });
    expect((await calcular()).limite).toBeNull();
    expect(passos).toEqual(['título', 'parcelas', 'cadastro']);
  });

  it('aprovado: a tolerância da D69, sem ler as faixas', async () => {
    const { calcular, passos } = montar({ titulo: APROVADO });
    expect((await calcular()).limite).toEqual({ maximo: '26.00', acima: null });
    expect(passos).toEqual(['título', 'parcelas', 'baixas', 'tetos', 'cadastro']);
  });

  it('aprovado, com teto e uma baixa anterior: o que resta do teto', async () => {
    const paga = {
      principal: reais('400.00'),
      multa: reais('30.00'),
      juros: reais('0'),
      data: dia('2027-03-11'),
    };
    const pagas = new Map([['p1', [paga]]]);
    const { calcular } = montar({ titulo: APROVADO, teto: reais('100.00'), pagas });
    expect((await calcular()).limite).toEqual({ maximo: '70.00', acima: null });
  });

  it('sem aprovação e o sugerido alcança a faixa: a recusa que a baixa daria', async () => {
    const { calcular } = montar({ faixas: proxima('1010.00') });
    const acima = { limite: '9.99', informado: '14.00', excesso: '4.01', totalComEncargos: '1014.00' };
    expect((await calcular()).limite).toEqual({
      maximo: '9.99',
      acima: { codigo: 'encargos_exigem_aprovacao', ...acima },
    });
  });

  it('sem encargo sugerido: o maximo aparece mesmo assim', async () => {
    const { calcular } = montar({ faixas: proxima('1010.00') });
    const { multa, juros, limite } = await calcular({ dataEfetiva: dia('2027-03-01') });
    expect([multa, juros, limite]).toEqual(['0.00', '0.00', { maximo: '9.99', acima: null }]);
  });

  it('sem encargo e as outras parcelas já na faixa: maximo zero, e nada acima', async () => {
    const paga = {
      principal: reais('1.00'),
      multa: reais('500.00'),
      juros: reais('0'),
      data: dia('2027-03-01'),
    };
    const { calcular } = montar({ outra: {}, pagas: new Map([['p2', [paga]]]), faixas: proxima('2100.00') });
    const { limite } = await calcular({ dataEfetiva: dia('2027-03-01') });
    expect(limite).toEqual({ maximo: '0.00', acima: null });
    expect((await calcular()).limite).toMatchObject({ maximo: '0.00', acima: { limite: '0.00' } });
  });
});
