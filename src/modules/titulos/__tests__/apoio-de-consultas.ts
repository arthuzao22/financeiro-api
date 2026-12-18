import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import {
  dono,
  inserirAnalitica,
  inserirCentro,
  inserirPessoa,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  baixarParcela,
  cancelarTitulo,
  criarEmpresaDeTitulos,
  type EmpresaDeTitulos,
  inserirParcela,
  inserirRateio,
  levarTituloA,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { banco } from '../../auth/__tests__/cenario-de-auth.js';
import { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { ParcelaDaAgendaDto } from '../mappers/parcela.mapper.js';
import { ParcelaMapper } from '../mappers/parcela.mapper.js';
import type { ResumoDoTituloDto, TotaisDosTitulosDto } from '../mappers/resumo-do-titulo.mapper.js';
import { ResumoDoTituloMapper } from '../mappers/resumo-do-titulo.mapper.js';
import { TituloMapper } from '../mappers/titulo.mapper.js';
import { AgendaDeParcelasRepository } from '../repositories/agenda-de-parcelas.repository.js';
import { ListagemDeTitulosRepository } from '../repositories/listagem-de-titulos.repository.js';
import { TitulosRepository } from '../repositories/titulos.repository.js';
import { ConsultaDeTitulosService } from '../services/consulta-de-titulos.service.js';
import { ParcelasService } from '../services/parcelas.service.js';
import { ListarParcelasValidator } from '../validators/listar-parcelas.validator.js';
import { ListarTitulosValidator } from '../validators/listar-titulos.validator.js';
import { TotaisDosTitulosValidator } from '../validators/totais-dos-titulos.validator.js';

/**
 * Apoio das consultas da S4.4 (QA): títulos gravados direto como dono, em qualquer estado (os
 * gatilhos exigem nascer aberto; baixa, liquidação e cancelamento vêm por UPDATE), e os services
 * de consulta da composição com relógio fixo (o "hoje" é do fuso da empresa, America/Sao_Paulo).
 */

export type Consulta = Readonly<Record<string, string>>;

export interface EmpresaDeConsulta extends EmpresaDeTitulos {
  readonly ator: Ator;
}

export async function empresaDeConsulta(): Promise<EmpresaDeConsulta> {
  const empresa = await criarEmpresaDeTitulos();
  const ator = Ator.doVinculo(
    { usuarioId: empresa.usuarioId, organizacaoId: empresa.organizacaoId, papel: 'admin_empresa' },
    ModulosAtivos.semAssinatura(),
  );
  return { ...empresa, ator };
}

export interface ParcelaDoCenario {
  readonly valor: string;
  readonly vencimento: string;
  /** Principal baixado depois de gravar (parcial ou liquidada pelo valor). */
  readonly baixado?: string;
}

export interface LinhaDoRateio {
  readonly categoriaId: string;
  readonly centroCustoId?: string;
  readonly valor: string;
}

export interface TituloDoCenario {
  readonly tipo?: 'pagar' | 'receber';
  readonly pessoaId?: string;
  readonly descricao?: string;
  readonly documentoNumero?: string | null;
  /** Primeiro dia do mês (a coluna é `date`). */
  readonly competencia?: string;
  /** Estado final; aberto ou aguardando_aprovacao nascem assim, os outros por UPDATE. */
  readonly status?: 'aberto' | 'aguardando_aprovacao' | 'liquidado' | 'cancelado' | 'rejeitado';
  readonly parcelas: readonly ParcelaDoCenario[];
  readonly rateio?: readonly LinhaDoRateio[];
  /** UUIDv7 escolhido (ordem da lista); padrão: um novo. */
  readonly id?: string | undefined;
}

export interface TituloGravado {
  readonly id: string;
  readonly parcelas: readonly string[];
}

function somaDe(parcelas: readonly ParcelaDoCenario[]): string {
  return parcelas
    .reduce((total, parcela) => total.somar(Dinheiro.deTexto(parcela.valor)), Dinheiro.zero())
    .paraDecimal();
}

async function inserirCabecalho(e: EmpresaDeConsulta, t: TituloDoCenario, id: string): Promise<void> {
  await dono.query(
    `insert into titulos (id, organizacao_id, tipo, pessoa_id, descricao, documento_numero, competencia,
                          valor_total, status, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      id,
      e.organizacaoId,
      t.tipo ?? 'pagar',
      t.pessoaId ?? e.pessoaId,
      t.descricao ?? 'Título de consulta',
      t.documentoNumero ?? null,
      t.competencia ?? '2027-03-01',
      somaDe(t.parcelas),
      t.status === 'aguardando_aprovacao' ? 'aguardando_aprovacao' : 'aberto',
      e.usuarioId,
    ],
  );
}

async function levarAoEstado(id: string, status: TituloDoCenario['status']): Promise<void> {
  if (status === 'cancelado') return cancelarTitulo(id);
  if (status === 'liquidado' || status === 'rejeitado') return levarTituloA(id, status);
}

/** Cabeçalho, parcelas (1..n), rateio, baixas e, por fim, o estado do título. */
export async function gravarTitulo(e: EmpresaDeConsulta, t: TituloDoCenario): Promise<TituloGravado> {
  const id = t.id ?? novoUuidV7();
  await inserirCabecalho(e, t, id);
  const parcelas: string[] = [];
  for (const [indice, parcela] of t.parcelas.entries()) {
    const dados = { valor: parcela.valor, vencimento: parcela.vencimento, numero: indice + 1 };
    parcelas.push(await inserirParcela({ organizacaoId: e.organizacaoId, tituloId: id, ...dados }));
  }
  for (const linha of t.rateio ?? []) {
    await inserirRateio({ organizacaoId: e.organizacaoId, tituloId: id, ...linha });
  }
  for (const [indice, parcela] of t.parcelas.entries()) {
    if (parcela.baixado !== undefined) await baixarParcela(parcelas[indice] ?? '', parcela.baixado);
  }
  await levarAoEstado(id, t.status);
  return { id, parcelas };
}

/** Pessoa cliente com nome e nome fantasia escolhidos. */
export async function cliente(e: EmpresaDeConsulta, nome: string, fantasia: string | null): Promise<string> {
  const id = await inserirPessoa({ organizacaoId: e.organizacaoId, ehCliente: true, ehFornecedor: false });
  await dono.query(`update pessoas set nome = $2, nome_fantasia = $3 where id = $1`, [id, nome, fantasia]);
  return id;
}

/** UUIDv7 crescentes (ms distintos), para a lista sair na ordem de criação do cenário. */
export function idsEmOrdem(quantos: number): string[] {
  const inicio = Date.now();
  return Array.from({ length: quantos }, (_, i) => novoUuidV7(inicio + i));
}

/** Base dos cenários do finance-analyst (hoje qua 10/03/2027, empresa A). */
export interface Base {
  readonly e: EmpresaDeConsulta;
  readonly clienteId: string;
  readonly categoriaB: string;
  readonly centroId: string;
  readonly t: Readonly<Record<'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6', string>>;
}

/** 10/03/2027 12:00 em São Paulo. */
export const HOJE_DA_BASE = '2027-03-10T15:00:00Z';

async function titulosDaBase(
  e: EmpresaDeConsulta,
  ref: { clienteId: string; categoriaB: string; centroId: string },
): Promise<Base['t']> {
  const [i1, i2, i3, i4, i5, i6] = idsEmOrdem(6);
  const g = async (t: TituloDoCenario): Promise<string> => (await gravarTitulo(e, t)).id;
  return {
    T1: await g({
      id: i1,
      descricao: 'Aluguel 50% de março',
      documentoNumero: 'NF 100',
      competencia: '2027-01-01',
      parcelas: [{ valor: '1000.00', vencimento: '2027-03-05' }],
      rateio: [{ categoriaId: e.categoriaId, centroCustoId: ref.centroId, valor: '1000.00' }],
    }),
    T2: await g({
      id: i2,
      descricao: 'Energia elétrica',
      documentoNumero: 'NF_123',
      competencia: '2027-02-01',
      parcelas: [
        { valor: '33.33', vencimento: '2027-03-09', baixado: '10.00' },
        { valor: '33.33', vencimento: '2027-03-10' },
        { valor: '33.34', vencimento: '2027-03-11' },
      ],
      rateio: [
        { categoriaId: ref.categoriaB, valor: '50.00' },
        { categoriaId: e.categoriaId, valor: '50.00' },
      ],
    }),
    T3: await g({
      id: i3,
      descricao: 'Aluguel 500 de fevereiro',
      status: 'liquidado',
      parcelas: [{ valor: '500.00', vencimento: '2027-03-01', baixado: '500.00' }],
    }),
    T4: await g({
      id: i4,
      descricao: 'Compra cancelada',
      status: 'cancelado',
      parcelas: [{ valor: '200.00', vencimento: '2027-03-01' }],
    }),
    T5: await g({
      id: i5,
      tipo: 'receber',
      pessoaId: ref.clienteId,
      descricao: 'Venda avulsa',
      documentoNumero: 'NFX123',
      parcelas: [{ valor: '0.01', vencimento: '2027-03-09' }],
    }),
    T6: await g({
      id: i6,
      tipo: 'receber',
      pessoaId: ref.clienteId,
      descricao: 'Contrato anual',
      parcelas: [
        { valor: '750.00', vencimento: '2027-03-01', baixado: '250.00' },
        { valor: '750.00', vencimento: '2027-04-01' },
      ],
    }),
  };
}

/** T1–T6 na empresa A e, na empresa B, um título igual ao T1 (nunca aparece em A). */
export async function montarBase(): Promise<Base & { readonly b: EmpresaDeConsulta; readonly tDeB: string }> {
  const e = await empresaDeConsulta();
  const ref = {
    clienteId: await cliente(e, 'Cliente Beta', 'Padaria Sol'),
    categoriaB: await inserirAnalitica({ organizacaoId: e.organizacaoId }),
    centroId: await inserirCentro({ organizacaoId: e.organizacaoId }),
  };
  const t = await titulosDaBase(e, ref);
  const b = await empresaDeConsulta();
  const tDeB = (
    await gravarTitulo(b, {
      descricao: 'Aluguel 50% de março',
      parcelas: [{ valor: '1000.00', vencimento: '2027-03-05' }],
    })
  ).id;
  return { e, ...ref, t, b, tDeB };
}

const listarValidator = new ListarTitulosValidator();
const totaisValidator = new TotaisDosTitulosValidator();
const parcelasValidator = new ListarParcelasValidator();

/** Mesma montagem de `src/composicao/titulos.ts` (consulta), com o relógio fixo. */
export function consultaEm(agora: string): ConsultaDeTitulosService {
  return new ConsultaDeTitulosService({
    banco,
    listagem: new ListagemDeTitulosRepository(),
    titulos: new TitulosRepository(),
    fuso: new FusoDaEmpresaRepository(),
    resumo: new ResumoDoTituloMapper(),
    mapper: new TituloMapper(),
    agora: () => new Date(agora),
  });
}

/** Mesma montagem de `montarParcelas`, com o relógio fixo. */
export function agendaEm(agora: string): ParcelasService {
  return new ParcelasService({
    banco,
    agenda: new AgendaDeParcelasRepository(),
    fuso: new FusoDaEmpresaRepository(),
    mapper: new ParcelaMapper(),
    agora: () => new Date(agora),
  });
}

export interface Relogio {
  readonly e: EmpresaDeConsulta;
  readonly agora: string;
}

/** Todas as páginas de GET /titulos (cursor até o fim). */
export async function todosOsTitulos(r: Relogio, consulta: Consulta = {}): Promise<ResumoDoTituloDto[]> {
  const servico = consultaEm(r.agora);
  const itens: ResumoDoTituloDto[] = [];
  let cursor: string | null = null;
  do {
    const comCursor: Consulta = cursor === null ? consulta : { ...consulta, cursor };
    const pagina = await servico.listar(r.e.ator, listarValidator.validar(comCursor));
    itens.push(...pagina.itens);
    cursor = pagina.proximoCursor;
  } while (cursor !== null);
  return itens;
}

export async function totaisEm(r: Relogio, consulta: Consulta = {}): Promise<TotaisDosTitulosDto> {
  return consultaEm(r.agora).totais(r.e.ator, totaisValidator.validar(consulta));
}

/** Todas as páginas de GET /parcelas. */
export async function todasAsParcelas(r: Relogio, consulta: Consulta = {}): Promise<ParcelaDaAgendaDto[]> {
  const servico = agendaEm(r.agora);
  const itens: ParcelaDaAgendaDto[] = [];
  let cursor: string | null = null;
  do {
    const comCursor: Consulta = cursor === null ? consulta : { ...consulta, cursor };
    const pagina = await servico.listar(r.e.ator, parcelasValidator.validar(comCursor));
    itens.push(...pagina.itens);
    cursor = pagina.proximoCursor;
  } while (cursor !== null);
  return itens;
}

export const ZERADO = {
  quantidade: 0,
  valorTotal: '0.00',
  valorBaixado: '0.00',
  saldo: '0.00',
  saldoVencido: '0.00',
} as const;

/** Totais no formato do DTO, a partir da tupla da tabela do parecer. */
export function totais(
  quantidade: number,
  valores: readonly [string, string, string, string],
): TotaisDosTitulosDto['pagar'] {
  const [valorTotal, valorBaixado, saldo, saldoVencido] = valores;
  return { quantidade, valorTotal, valorBaixado, saldo, saldoVencido };
}
