// S6.5b · a prévia por dentro: a ordem das leituras e das recusas, o "hoje" da empresa e os padrões.
import { describe, expect, it } from 'vitest';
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
}

interface Montada {
  readonly passos: readonly string[];
  readonly calcular: (entrada?: Partial<EntradaPreviaDaBaixa>) => Promise<PreviaDaBaixaDto>;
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
        return Promise.resolve([{ ...PARCELA, ...cena.parcela }]);
      },
      cadastroAlterado: async () => {
        passos.push('cadastro');
        return Promise.resolve(true);
      },
    },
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
      cadastroAlterado: true,
    });
    expect(passos).toEqual(['título', 'parcelas', 'cadastro']);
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
