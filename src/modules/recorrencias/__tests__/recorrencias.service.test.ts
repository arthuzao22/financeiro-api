// S8.3a · os services com os repositórios falsos: ordem da gravação, autoria, paginação e DTO.
import { describe, expect, it, vi } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { encargosAGravar } from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import { Banco } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import type { EventoDeDominio, RegistroDeAuditoria } from '../../../infra/transicoes/portas.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { RecorrenciaMapper } from '../mappers/recorrencia.mapper.js';
import type { ModeloDaRecorrencia } from '../repositories/linha-da-recorrencia.js';
import {
  RecorrenciaGeracoesRepository,
  type TituloGerado,
} from '../repositories/recorrencia-geracoes.repository.js';
import { RecorrenciaRateiosRepository } from '../repositories/recorrencia-rateios.repository.js';
import {
  RecorrenciaValoresRepository,
  type ValorDaRecorrencia,
} from '../repositories/recorrencia-valores.repository.js';
import { RecorrenciasRepository } from '../repositories/recorrencias.repository.js';
import { ConsultaDeRecorrenciasService } from '../services/consulta-de-recorrencias.service.js';
import {
  LeituraDeRecorrencias,
  type RepositoriosDaRecorrencia,
} from '../services/leitura-de-recorrencias.js';
import { RecorrenciasService } from '../services/recorrencias.service.js';
import { PedidoDeGeracao } from '../services/pedido-de-geracao.js';
import { VisaoDeRecorrencias } from '../services/visao-de-recorrencias.js';
import { CriarRecorrenciaValidator } from '../validators/criar-recorrencia.validator.js';

const uuid = (fim: number): string => `019b0000-0000-7000-8000-${String(fim).padStart(12, '0')}`;
const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const [EMPRESA, ANA, PESSOA, CATEGORIA] = [uuid(1), uuid(2), uuid(3), uuid(4)];
const ator = Ator.doVinculo(
  { usuarioId: ANA, organizacaoId: EMPRESA, papel: 'financeiro' },
  ModulosAtivos.semAssinatura(),
);
const origem = { ip: null, userAgent: null, requestId: null };

const modelo = (id: string, troca: Partial<ModeloDaRecorrencia> = {}): ModeloDaRecorrencia => ({
  id,
  tipo: 'pagar',
  status: 'ativa',
  pessoa: { id: PESSOA, nome: 'Imobiliária' },
  descricao: 'Aluguel',
  contaPrevistaId: null,
  competencia: 'mes_do_vencimento',
  encargos: encargosAGravar(null),
  frequencia: 'mensal',
  intervalo: null,
  diaDeReferencia: null,
  inicio: data('2027-01-10'),
  fim: null,
  ocorrenciasMax: null,
  ocorrenciasGeradas: 0,
  antecedenciaDias: 10,
  proximaData: data('2027-01-10'),
  bloqueio: null,
  duplicidadeConfirmadaPor: null,
  atrasoLiberadoAte: null,
  criadaEm: new Date('2027-01-01T12:00:00Z'),
  versao: 1,
  ...troca,
});

const valor = (recorrenciaId: string, texto: string, desde: string): ValorDaRecorrencia => ({
  id: uuid(90),
  recorrenciaId,
  valor: Dinheiro.deTexto(texto),
  vigenteDesde: data(desde),
});

interface Lidos {
  readonly modelos: readonly ModeloDaRecorrencia[];
  readonly valores: readonly ValorDaRecorrencia[];
  readonly gerados?: readonly TituloGerado[];
}

interface Chamadas {
  readonly recorrencias: unknown[];
  readonly valores: unknown[];
  readonly listas: unknown[];
  readonly historicos: unknown[];
  readonly paginas: unknown[];
}

interface Bancada {
  readonly passos: string[];
  readonly auditados: RegistroDeAuditoria[];
  /** O que saiu para o outbox, fora as transições. */
  readonly eventos: EventoDeDominio[];
  /** Com que argumentos cada repositório foi chamado, sem a transação. */
  readonly chamadas: Chamadas;
  readonly criacao: RecorrenciasService;
  readonly consulta: ConsultaDeRecorrenciasService;
}

function valoresFalsos(
  lidos: Lidos['valores'],
  { passos, chamadas }: Pick<Bancada, 'passos' | 'chamadas'>,
): RecorrenciaValoresRepository {
  const valores = new RecorrenciaValoresRepository();
  vi.spyOn(valores, 'inserir').mockImplementation(async (_tx, novo) => {
    passos.push('valor');
    chamadas.valores.push(novo);
    await Promise.resolve();
  });
  vi.spyOn(valores, 'das').mockImplementation(async (_tx, _empresa, ids) => {
    chamadas.historicos.push(ids);
    return Promise.resolve([...lidos]);
  });
  return valores;
}

function repositoriosFalsos(
  { modelos, valores: lidos }: Lidos,
  { passos, chamadas }: Pick<Bancada, 'passos' | 'chamadas'>,
): RepositoriosDaRecorrencia {
  const recorrencias = new RecorrenciasRepository();
  vi.spyOn(recorrencias, 'inserir').mockImplementation(async (_tx, nova) => {
    passos.push('recorrencia');
    chamadas.recorrencias.push(nova);
    await Promise.resolve();
  });
  vi.spyOn(recorrencias, 'obter').mockResolvedValue(modelos[0] ?? null);
  vi.spyOn(recorrencias, 'listar').mockImplementation(async (_tx, consulta) => {
    chamadas.listas.push(consulta);
    return Promise.resolve([...modelos]);
  });
  const rateios = new RecorrenciaRateiosRepository();
  const linha = { categoriaId: CATEGORIA, centroDeCustoId: null, natureza: 'despesa' };
  vi.spyOn(rateios, 'inserirLote').mockImplementation(async () => {
    passos.push('rateio');
    await Promise.resolve();
  });
  vi.spyOn(rateios, 'da').mockResolvedValue([{ ...linha, percentual: Percentual.deTexto('100') }]);
  return { recorrencias, rateios, valores: valoresFalsos(lidos, { passos, chamadas }) };
}

function geracoesFalsas(gerados: readonly TituloGerado[], chamadas: Chamadas): RecorrenciaGeracoesRepository {
  const geracoes = new RecorrenciaGeracoesRepository();
  vi.spyOn(geracoes, 'pagina').mockImplementation(async (_tx, pagina) => {
    chamadas.paginas.push(pagina);
    return Promise.resolve([...gerados]);
  });
  return geracoes;
}

/** 01/01/2027 às 02h UTC: ainda 31/12/2026 em São Paulo. */
const VIRADA = new Date('2027-01-01T02:00:00Z');

function bancada(lidos: Lidos, fuso = 'America/Sao_Paulo'): Bancada {
  const passos: string[] = [];
  const auditados: RegistroDeAuditoria[] = [];
  const eventos: EventoDeDominio[] = [];
  const chamadas: Chamadas = { recorrencias: [], valores: [], listas: [], historicos: [], paginas: [] };
  const banco = new Banco('postgresql://inerte:1/nenhum');
  vi.spyOn(banco, 'comTenant').mockImplementation(async (_ator, operacao) => operacao(txInerte()));
  const repositorioDoFuso = new FusoDaEmpresaRepository();
  vi.spyOn(repositorioDoFuso, 'ler').mockResolvedValue(fuso);
  const repositorios = repositoriosFalsos(lidos, { passos, chamadas });
  const publicar = async (_tx: unknown, evento: EventoDeDominio): Promise<void> => {
    eventos.push(evento);
    await Promise.resolve();
  };
  const comum = {
    ...repositorios,
    banco,
    leitura: new LeituraDeRecorrencias(repositorios),
    geracoes: geracoesFalsas(lidos.gerados ?? [], chamadas),
    mapper: new RecorrenciaMapper(),
    geracao: new PedidoDeGeracao({ publicar }),
    visao: new VisaoDeRecorrencias({ fuso: repositorioDoFuso, agora: () => VIRADA }),
  };
  const criacao = new RecorrenciasService({
    ...comum,
    referencias: {
      conferir: async (_tx, referencias) => {
        passos.push(`referencias de ${referencias.pessoaId}`);
        await Promise.resolve();
      },
    },
    auditor: {
      registrar: async (_tx, registro) => {
        passos.push('auditoria');
        auditados.push(registro);
        await Promise.resolve();
      },
      registrarLote: async () => Promise.reject(new Error('a criação grava um registro só')),
    },
    novoId: () => uuid(50),
  });
  return {
    passos,
    auditados,
    eventos,
    chamadas,
    criacao,
    consulta: new ConsultaDeRecorrenciasService(comum),
  };
}

const entrada = (inicio: string): ReturnType<CriarRecorrenciaValidator['validar']> =>
  new CriarRecorrenciaValidator().validar({
    tipo: 'pagar',
    pessoaId: PESSOA,
    descricao: 'Aluguel',
    rateio: [{ categoriaId: CATEGORIA, percentual: '100' }],
    valor: '1500.00',
    frequencia: 'mensal',
    inicio,
  });

const GRAVADA = { modelos: [modelo(uuid(50))], valores: [valor(uuid(50), '1500.00', '2027-01-10')] };

describe('criar', () => {
  it('confere as referências, grava recorrência, rateio e valor, nesta ordem, e audita (RN-18)', async () => {
    const { passos, auditados, eventos, chamadas, criacao } = bancada(GRAVADA);
    const criada = await criacao.criar({ ator, entrada: entrada('2027-01-10'), origem });

    expect(passos).toEqual([`referencias de ${PESSOA}`, 'recorrencia', 'rateio', 'valor', 'auditoria']);
    const criadoPor = ANA;
    expect(chamadas.recorrencias).toMatchObject([{ id: uuid(50), organizacaoId: EMPRESA, criadoPor }]);
    const vigenteDesde = data('2027-01-10');
    expect(chamadas.valores).toMatchObject([{ recorrenciaId: uuid(50), vigenteDesde, criadoPor }]);
    expect(auditados).toMatchObject([
      { acao: 'recorrencia.criar', entidadeTipo: 'recorrencia', entidadeId: uuid(50), usuarioId: ANA },
    ]);
    // Vence em 10/01 com 10 dias de antecedência: em 31/12 já está no prazo (D117 i).
    expect(eventos).toMatchObject([{ tipo: 'recorrencia.a_gerar', agregadoId: uuid(50) }]);
    expect(criada).toMatchObject({ id: uuid(50), valorAtual: '1500.00', gerarEm: '2026-12-31' });
  });

  it('D117 b: o hoje é o do fuso da empresa', async () => {
    const pedido = { ator, entrada: entrada('2026-12-31'), origem };
    await expect(bancada(GRAVADA).criacao.criar(pedido)).resolves.toMatchObject({ id: uuid(50) });
    const emUtc = bancada(GRAVADA, 'UTC');
    await expect(emUtc.criacao.criar(pedido)).rejects.toMatchObject({
      codigo: 'recorrencia_invalida',
      detalhes: { motivo: 'inicio_no_passado' },
    });
    expect(emUtc.passos).toEqual([]);
  });
});

describe('consulta', () => {
  it('lê uma a mais, junta os valores de cada uma e aponta o cursor da última', async () => {
    const modelos = [modelo(uuid(12)), modelo(uuid(11)), modelo(uuid(10))];
    const valores = [
      valor(uuid(11), '20.00', '2027-01-10'),
      valor(uuid(12), '10.00', '2027-01-10'),
      valor(uuid(12), '12.00', '2027-02-10'),
      valor(uuid(10), '30.00', '2027-01-10'),
    ];
    const { consulta, chamadas } = bancada({ modelos, valores });
    const pagina = await consulta.listar(ator, { limite: 2 });

    expect(pagina.itens.map(({ id, valorAtual }) => [id, valorAtual])).toEqual([
      [uuid(12), '10.00'],
      [uuid(11), '20.00'],
    ]);
    expect(pagina.itens[0]).not.toHaveProperty('valores');
    expect(chamadas.historicos).toEqual([[uuid(12), uuid(11), uuid(10)]]);
    await consulta.listar(ator, { limite: 3, cursor: pagina.proximoCursor ?? '' });
    expect(chamadas.listas.at(-1)).toMatchObject({ aposId: uuid(11), quantas: 4 });
  });

  it('sem nenhuma, não há cursor; cursor adulterado → cursor_invalido; id sem recorrência → 404', async () => {
    const { consulta } = bancada({ modelos: [], valores: [] });
    expect(await consulta.listar(ator, { limite: 2 })).toEqual({ itens: [], proximoCursor: null });
    await expect(consulta.listar(ator, { limite: 2, cursor: 'x' })).rejects.toMatchObject({
      codigo: 'cursor_invalido',
    });
    await expect(consulta.obter(ator, uuid(7))).rejects.toMatchObject({ codigo: 'nao_encontrado' });
    const titulos = consulta.listarTitulos(ator, uuid(7), { limite: 2 });
    await expect(titulos).rejects.toMatchObject({ codigo: 'nao_encontrado' });
  });

  it('títulos gerados: lê um a mais, e o cursor é a data do último da página', async () => {
    const gerados = ['2027-03-10', '2027-02-10', '2027-01-10'].map((vencimento, indice) => ({
      id: uuid(70 + indice),
      vencimento: data(vencimento),
      valor: Dinheiro.deTexto('10.00'),
      status: 'cancelado' as const,
    }));
    const { consulta, chamadas } = bancada({ ...GRAVADA, gerados });
    const pagina = await consulta.listarTitulos(ator, uuid(50), { limite: 2 });
    expect(pagina.itens).toEqual([
      { id: uuid(70), vencimento: '2027-03-10', valor: '10.00', status: 'cancelado' },
      { id: uuid(71), vencimento: '2027-02-10', valor: '10.00', status: 'cancelado' },
    ]);
    const cursor = pagina.proximoCursor ?? '';
    const ultima = await consulta.listarTitulos(ator, uuid(50), { limite: 3, cursor });
    expect(ultima.proximoCursor).toBeNull();
    expect(chamadas.paginas).toMatchObject([
      { aposData: null, quantos: 3 },
      { aposData: '2027-02-10', quantos: 4 },
    ]);
    const ruim = consulta.listarTitulos(ator, uuid(50), { limite: 3, cursor: 'x' });
    await expect(ruim).rejects.toMatchObject({ codigo: 'cursor_invalido' });
  });
});

describe('RecorrenciaMapper', () => {
  const mapper = new RecorrenciaMapper();
  const visao = { ator, hoje: data('2027-01-05') };

  it('encerrada: sem próxima data, geração, valor atual nem ações (D119 g)', () => {
    const valores = [valor('r', '10.00', '2027-01-10'), valor('r', '12.00', '2027-02-10')];
    const dados = { ...modelo('r', { status: 'encerrada', proximaData: null }), valores };
    const dto = mapper.resumoParaDto(dados, visao);
    expect([dto.proximaData, dto.gerarEm, dto.valorAtual, dto.encargos]).toEqual([null, null, null, null]);
    expect(dto.acoesPermitidas).toEqual([]);
  });

  it('pausada: guarda a próxima data, mas não diz quando gera; o valor é o de quando retomaria hoje (D119 g)', () => {
    const valores = [valor('r', '10.00', '2027-01-10'), valor('r', '12.00', '2027-02-10')];
    const naPausa = (hoje: string, fim: string | null = null): unknown[] => {
      const pausada = modelo('r', { status: 'pausada', fim: fim === null ? null : data(fim) });
      const dto = mapper.resumoParaDto({ ...pausada, valores }, { ator, hoje: data(hoje) });
      return [dto.proximaData, dto.gerarEm, dto.valorAtual];
    };
    expect(naPausa('2027-01-05')).toEqual(['2027-01-10', null, '10.00']);
    expect(naPausa('2027-01-11')).toEqual(['2027-01-10', null, '12.00']);
    expect(naPausa('2027-01-11', '2027-02-09')).toEqual(['2027-01-10', null, null]);
  });

  it('encargos e bloqueio preenchidos', () => {
    const encargos = encargosAGravar({
      multa: Percentual.deTexto('2'),
      jurosAoMes: Percentual.deTexto('1'),
    });
    const bloqueio = { codigo: 'possivel_duplicidade', desde: new Date('2027-01-05T10:00:00Z') };
    const valores = [valor('r', '10.00', '2027-01-10')];
    expect(mapper.resumoParaDto({ ...modelo('r', { encargos, bloqueio }), valores }, visao)).toMatchObject({
      encargos: { multa: '2.0000', jurosAoMes: '1.0000', desconto: '0.00', descontoDias: null },
      bloqueio: { codigo: 'possivel_duplicidade', desde: '2027-01-05T10:00:00.000Z' },
    });
  });
});
