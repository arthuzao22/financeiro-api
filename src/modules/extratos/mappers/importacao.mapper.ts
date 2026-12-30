import type { ContaDoArquivo, SituacaoDaConta } from '../../../domain/extratos/conta-do-arquivo.js';
import type { MapeamentoCsv } from '../../../domain/extratos/csv/mapeamento-csv.js';
import {
  type AcaoDaImportacao,
  maquinaDaImportacao,
  type StatusDaImportacao,
} from '../../../domain/extratos/importacao.maquina.js';
import type { AvisoDoArquivo, AvisoDoLancamento } from '../../../domain/extratos/leitor-de-extrato.js';
import type { ConferenciaDoSaldo } from '../../../domain/extratos/saldo-informado.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { ContaDoExtrato } from '../../contas-financeiras/services/contas-para-extrato.service.js';
import type { ImportacaoAReimportar } from '../repositories/linhas-desfeitas.repository.js';
import { contextoDaImportacao, type ImportacaoNaConta } from '../services/contexto-da-importacao.js';
import type {
  ContadoresDaImportacao,
  DadosDaImportacao,
  FormatoDoExtrato,
} from '../repositories/importacoes.repository.js';
import type { LinhaDaPrevia, MotivoNaPrevia, SituacaoNaPrevia } from '../repositories/linha-da-previa.js';

export interface FalhaDto {
  readonly codigo: string;
  readonly erros: readonly {
    readonly linha: number;
    readonly posicao: number;
    readonly codigo: string;
    readonly campo: string | null;
  }[];
}

export interface ContaDoArquivoDto {
  readonly situacao: SituacaoDaConta;
  readonly lida: ContaDoArquivo | null;
  readonly outras: readonly ContaDoArquivo[];
}

export interface SaldoInformadoDto {
  readonly valor: string;
  readonly data: string;
  readonly calculado: string | null;
  readonly diferenca: string | null;
}

export interface ImportacaoDto {
  readonly id: string;
  readonly contaId: string;
  readonly arquivoId: string;
  readonly formato: FormatoDoExtrato;
  readonly mapeamento: MapeamentoCsv | null;
  readonly status: StatusDaImportacao;
  readonly falha: FalhaDto | null;
  readonly contaDoArquivo: ContaDoArquivoDto | null;
  readonly saldoInformado: SaldoInformadoDto | null;
  readonly avisos: readonly AvisoDoArquivo[];
  readonly contadores: ContadoresDaImportacao;
  readonly pendentes: number;
  readonly expiraEm: string;
  readonly vencida: boolean;
  readonly criadaPor: string;
  readonly criadaEm: string;
  readonly versao: number;
  readonly acoesPermitidas: readonly AcaoDaImportacao[];
}

export interface LinhaDaPreviaDto {
  readonly id: string;
  readonly posicao: number;
  readonly situacao: SituacaoNaPrevia;
  readonly motivo: MotivoNaPrevia | null;
  readonly data: string | null;
  readonly valor: string | null;
  readonly descricao: string;
  readonly documento: string | null;
  readonly avisos: readonly AvisoDoLancamento[];
}

export interface PreviaDto extends ImportacaoDto {
  readonly linhas: readonly LinhaDaPreviaDto[];
}

/** O que entrou no extrato ao confirmar. */
export interface ResultadoDaConfirmacaoDto {
  readonly novas: number;
  readonly duplicadasAceitas: number;
  readonly duplicadasRecusadas: number;
}

export interface ImportacaoConfirmadaDto extends ImportacaoDto {
  readonly resultado: ResultadoDaConfirmacaoDto;
}

export interface ImportacaoDesfeitaDto extends ImportacaoDto {
  readonly linhasAnuladas: number;
  readonly reimportar: readonly ImportacaoAReimportar[];
}

export interface ImportacaoLida extends Pick<ImportacaoNaConta, 'temLancamentoSolto'> {
  readonly importacao: DadosDaImportacao;
  readonly conta: Pick<ContaDoExtrato, 'ativa' | 'aceitaExtrato'>;
  readonly conferencia: ConferenciaDoSaldo | null;
}

function acoesDe(lida: ImportacaoLida, ator: Ator): AcaoDaImportacao[] {
  return maquinaDaImportacao.acoesPermitidas({
    estado: lida.importacao.status,
    contexto: contextoDaImportacao(lida),
    ator,
    origem: 'painel',
  });
}

function falhaDto({ falha }: DadosDaImportacao): FalhaDto | null {
  if (falha === null) return null;
  const erros = falha.erros.map(({ linha, posicao, codigo, campo = null }) => ({
    linha,
    posicao,
    codigo,
    campo,
  }));
  return { codigo: falha.codigo, erros };
}

function contaDto({ contaSituacao, contasDoArquivo }: DadosDaImportacao): ContaDoArquivoDto | null {
  if (contaSituacao === null) return null;
  return { situacao: contaSituacao, lida: null, outras: [], ...contasDoArquivo };
}

function saldoDto({ importacao, conferencia }: ImportacaoLida): SaldoInformadoDto | null {
  const { saldoInformado } = importacao;
  if (saldoInformado === null) return null;
  return {
    valor: saldoInformado.valor.paraDecimal(),
    data: saldoInformado.data.paraTexto(),
    calculado: conferencia?.calculado.paraDecimal() ?? null,
    diferenca: conferencia?.diferenca.paraDecimal() ?? null,
  };
}

/** A importação e as linhas da prévia, para quem importa. Os dados do banco no arquivo aparecem inteiros. */
export class ImportacaoMapper {
  paraDto(lida: ImportacaoLida, ator: Ator): ImportacaoDto {
    const { importacao } = lida;
    const { id, contaId, arquivoId, formato, mapeamento, status, avisos, contadores, pendentes } = importacao;
    return {
      id,
      contaId,
      arquivoId,
      formato,
      mapeamento,
      status,
      falha: falhaDto(importacao),
      contaDoArquivo: contaDto(importacao),
      saldoInformado: saldoDto(lida),
      avisos,
      contadores,
      pendentes,
      expiraEm: importacao.expiraEm.toISOString(),
      vencida: importacao.vencida,
      criadaPor: importacao.criadaPor,
      criadaEm: importacao.criadaEm.toISOString(),
      versao: importacao.versao,
      acoesPermitidas: acoesDe(lida, ator),
    };
  }

  linhaParaDto({ data, valor, ...linha }: LinhaDaPrevia): LinhaDaPreviaDto {
    return { ...linha, data: data?.paraTexto() ?? null, valor: valor?.paraDecimal() ?? null };
  }
}
