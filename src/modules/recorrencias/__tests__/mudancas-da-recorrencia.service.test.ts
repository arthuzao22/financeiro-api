// S8.3b · edição e valor com os repositórios falsos: ordem da gravação, editor e o que não grava.
import { describe, expect, it, vi } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { encargosAGravar } from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import { Banco } from '../../../infra/db/banco.js';
import { txInerte } from '../../../infra/db/__tests__/tx-inerte.js';
import { criarLogger } from '../../../infra/logger.js';
import type { EventoDeDominio, RegistroDeAuditoria } from '../../../infra/transicoes/portas.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import { RecorrenciaMapper } from '../mappers/recorrencia.mapper.js';
import { RecorrenciaGeracoesRepository } from '../repositories/recorrencia-geracoes.repository.js';
import { RecorrenciaRateiosRepository } from '../repositories/recorrencia-rateios.repository.js';
import { RecorrenciaValoresRepository } from '../repositories/recorrencia-valores.repository.js';
import { RecorrenciasRepository } from '../repositories/recorrencias.repository.js';
import { EdicaoDeRecorrenciaService } from '../services/edicao-de-recorrencia.service.js';
import { EscritaEmRecorrenciaService } from '../services/escrita-em-recorrencia.service.js';
import { LeituraDeRecorrencias, type RecorrenciaCompleta } from '../services/leitura-de-recorrencias.js';
import {
  MAXIMO_DE_GERADOS,
  ValoresDaRecorrenciaService,
} from '../services/valores-da-recorrencia.service.js';
import { PedidoDeGeracao } from '../services/pedido-de-geracao.js';
import { VisaoDeRecorrencias } from '../services/visao-de-recorrencias.js';

const uuid = (fim: number): string => `019b0000-0000-7000-8000-${String(fim).padStart(12, '0')}`;
const data = (texto: string): DataDeNegocio => DataDeNegocio.deTexto(texto);
const [EMPRESA, ANA, ID, VALOR] = [uuid(1), uuid(2), uuid(3), uuid(4)];
const ator = Ator.doVinculo(
  { usuarioId: ANA, organizacaoId: EMPRESA, papel: 'financeiro' },
  ModulosAtivos.semAssinatura(),
);
const pedido = { ator, id: ID, origem: { ip: null, userAgent: null, requestId: null } };
const rateio = [{ categoriaId: uuid(5), centroDeCustoId: null, percentual: Percentual.deTexto('100') }];

const GRAVADA: RecorrenciaCompleta = {
  id: ID,
  tipo: 'pagar',
  status: 'ativa',
  pessoa: { id: uuid(6), nome: 'Imobiliária' },
  descricao: 'Aluguel',
  contaPrevistaId: null,
  competencia: 'mes_do_vencimento',
  encargos: encargosAGravar(null),
  frequencia: 'mensal',
  intervalo: null,
  diaDeReferencia: null,
  inicio: data('2027-02-10'),
  fim: null,
  ocorrenciasMax: null,
  ocorrenciasGeradas: 0,
  antecedenciaDias: 10,
  proximaData: data('2027-02-10'),
  bloqueio: null,
  duplicidadeConfirmadaPor: null,
  atrasoLiberadoAte: null,
  criadaEm: new Date('2027-01-01T12:00:00Z'),
  versao: 1,
  rateio: rateio.map((linha) => ({ ...linha, natureza: 'despesa' })),
  valores: [
    { id: VALOR, recorrenciaId: ID, valor: Dinheiro.deTexto('100.00'), vigenteDesde: data('2027-02-10') },
  ],
};

interface Bancada {
  readonly passos: string[];
  readonly editores: unknown[];
  readonly auditados: RegistroDeAuditoria[];
  /** O que saiu para o outbox, fora as transições. */
  readonly eventos: EventoDeDominio[];
  readonly geracoes: RecorrenciaGeracoesRepository;
  readonly edicao: EdicaoDeRecorrenciaService;
  readonly valores: ValoresDaRecorrenciaService;
}

/** `gravou: false` = o UPDATE não achou a versão lida. */
function bancada({ gravou = true } = {}): Bancada {
  const passos: string[] = [];
  const editores: unknown[] = [];
  const auditados: RegistroDeAuditoria[] = [];
  const eventos: EventoDeDominio[] = [];
  const anotando =
    <T>(passo: string, resultado: T) =>
    async (): Promise<T> => {
      passos.push(passo);
      return Promise.resolve(resultado);
    };
  const banco = new Banco('postgresql://inerte:1/nenhum');
  vi.spyOn(banco, 'comTenant').mockImplementation(async (_ator, operacao) => operacao(txInerte()));
  const fuso = new FusoDaEmpresaRepository();
  vi.spyOn(fuso, 'ler').mockResolvedValue('America/Sao_Paulo');
  const recorrencias = new RecorrenciasRepository();
  vi.spyOn(recorrencias, 'travar').mockImplementation(anotando('trava', { versao: 1, status: 'ativa' }));
  vi.spyOn(recorrencias, 'atualizar').mockImplementation(async (_tx, { editorSensivel }) => {
    editores.push(editorSensivel);
    return anotando('recorrencia', gravou)();
  });
  vi.spyOn(recorrencias, 'registrarMudancaDeValor').mockImplementation(async (_tx, { editorSensivel }) => {
    editores.push(editorSensivel);
    return anotando('recorrencia', gravou)();
  });
  const rateios = new RecorrenciaRateiosRepository();
  vi.spyOn(rateios, 'apagarDa').mockImplementation(anotando('apaga rateio', undefined));
  vi.spyOn(rateios, 'inserirLote').mockImplementation(anotando('rateio', undefined));
  const valores = new RecorrenciaValoresRepository();
  vi.spyOn(valores, 'inserir').mockImplementation(anotando('valor', undefined));
  vi.spyOn(valores, 'corrigir').mockImplementation(anotando('corrige valor', true));
  const geracoes = new RecorrenciaGeracoesRepository();
  vi.spyOn(geracoes, 'existeDesde').mockResolvedValue(false);
  vi.spyOn(geracoes, 'naoCancelados').mockResolvedValue([]);
  const leitura = new LeituraDeRecorrencias({ recorrencias, rateios, valores });
  vi.spyOn(leitura, 'completa').mockResolvedValue(GRAVADA);
  const auditor = {
    registrar: async (_tx: unknown, registro: RegistroDeAuditoria): Promise<void> => {
      auditados.push(registro);
      await anotando('auditoria', undefined)();
    },
    registrarLote: async (): Promise<void> => Promise.reject(new Error('um registro só')),
  };
  const publicar = async (_tx: unknown, evento: EventoDeDominio): Promise<void> => {
    eventos.push(evento);
    await Promise.resolve();
  };
  const comum = {
    banco,
    recorrencias,
    rateios,
    valores,
    escrita: new EscritaEmRecorrenciaService({ recorrencias, leitura, auditor }),
    referencias: { conferirTroca: anotando('referencias', undefined) },
    mapper: new RecorrenciaMapper(),
    geracao: new PedidoDeGeracao({ publicar }),
    logger: criarLogger('silent'),
    visao: new VisaoDeRecorrencias({ fuso, agora: () => new Date('2027-01-05T12:00:00Z') }),
    novoId: () => uuid(50),
  };
  return {
    passos,
    editores,
    auditados,
    eventos,
    geracoes,
    edicao: new EdicaoDeRecorrenciaService(comum),
    valores: new ValoresDaRecorrenciaService({ ...comum, geracoes }),
  };
}

const novo = { versao: 1, valor: Dinheiro.deTexto('120.00'), vigenteDesde: data('2027-03-10') };

describe('ordem da gravação', () => {
  it('a recorrência, com o editor, vem antes do rateio e do valor do início', async () => {
    const { edicao, passos, editores, auditados } = bancada();
    const duas = ['60', '40'].map((percentual, indice) => ({
      categoriaId: uuid(5 + indice),
      centroDeCustoId: null,
      percentual: Percentual.deTexto(percentual),
    }));
    await edicao.editar({ ...pedido, entrada: { versao: 1, rateio: duas, inicio: data('2027-01-20') } });
    const gravacao = ['recorrencia', 'apaga rateio', 'rateio', 'valor'];
    expect(passos).toEqual(['trava', 'referencias', ...gravacao, 'auditoria']);
    expect(editores).toEqual([ANA]);
    expect(auditados).toMatchObject([{ acao: 'recorrencia.editar', entidadeId: ID, usuarioId: ANA }]);
  });

  it('edição não sensível não leva editor; sem mudança, nada é gravado', async () => {
    const { edicao, passos, editores } = bancada();
    await edicao.editar({ ...pedido, entrada: { versao: 1, descricao: 'Aluguel' } });
    expect(passos).toEqual(['trava']);
    await edicao.editar({ ...pedido, entrada: { versao: 1, descricao: 'Outra' } });
    expect(passos.slice(1)).toEqual(['trava', 'referencias', 'recorrencia', 'auditoria']);
    expect(editores).toEqual([null]);
  });

  it('o editor vem antes do valor, ao incluir e ao corrigir', async () => {
    const { valores, passos, editores } = bancada();
    await valores.alterar({ ...pedido, entrada: novo });
    await valores.corrigir({ ...pedido, valorId: VALOR, entrada: novo });
    const [incluiu, corrigiu] = ['valor', 'corrige valor'];
    expect(passos).toEqual([
      ...['trava', 'recorrencia', incluiu, 'auditoria'],
      ...['trava', 'recorrencia', corrigiu, 'auditoria'],
    ]);
    expect(editores).toEqual([ANA, ANA]);
  });
});

describe('recusas', () => {
  it('o UPDATE que não achou a versão lida → 409, sem auditar', async () => {
    const { edicao, valores, auditados } = bancada({ gravou: false });
    const alterado = { codigo: 'estado_alterado' };
    const edicaoPerdida = edicao.editar({ ...pedido, entrada: { versao: 1, descricao: 'Outra' } });
    await expect(edicaoPerdida).rejects.toMatchObject(alterado);
    await expect(valores.alterar({ ...pedido, entrada: novo })).rejects.toMatchObject(alterado);
    expect(auditados).toEqual([]);
  });

  it('valor de outra recorrência → 404', async () => {
    const correcao = bancada().valores.corrigir({ ...pedido, valorId: uuid(99), entrada: novo });
    await expect(correcao).rejects.toMatchObject({ codigo: 'nao_encontrado' });
  });
});

it('D117 f: devolve até 100 gerados e avisa que há mais', async () => {
  const { valores, geracoes } = bancada();
  const gerados = Array.from({ length: MAXIMO_DE_GERADOS + 1 }, (_nada, indice) => ({
    id: uuid(1000 + indice),
    vencimento: data('2027-03-10').somarMeses(indice),
    valor: Dinheiro.deTexto('100.00'),
    status: 'aberto' as const,
  }));
  const lidos = vi.spyOn(geracoes, 'naoCancelados').mockResolvedValue(gerados);
  const { titulosGerados, haMais } = await valores.alterar({ ...pedido, entrada: novo });
  expect([titulosGerados.length, haMais, titulosGerados.at(-1)?.id]).toEqual([100, true, uuid(1099)]);
  expect(lidos.mock.calls[0]?.[1]).toMatchObject({ antesDe: null, quantos: 101 });
});
