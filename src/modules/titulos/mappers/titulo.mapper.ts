import {
  situacaoDaAprovacao,
  type SituacaoDaAprovacao,
} from '../../../domain/aprovacoes/situacao-da-aprovacao.js';
import { valorPagoDa } from '../../../domain/baixas/baixa.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { acoesDaBaixa, type AcaoDaBaixaNoPainel } from '../../../domain/titulos/acoes-da-baixa.js';
import { acoesDoTitulo, type AcaoDoTituloNoPainel } from '../../../domain/titulos/acoes-do-titulo.js';
import { cadastroAlterado } from '../../../domain/titulos/aviso-de-cadastro.js';
import type { StatusDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import type { TipoDeAnexo } from '../../../domain/titulos/anexos-do-titulo.js';
import { modoDoRateio, type ModoDoRateio } from '../../../domain/titulos/rateio.js';
import { estaVencida } from '../../../domain/titulos/situacao-da-parcela.js';
import type { StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { arquivoParaDto, type ArquivoDto } from '../../arquivos/mappers/arquivo.mapper.js';
import type { DadosDaBaixaDoTitulo } from '../repositories/baixas-do-titulo.js';
import type { DadosDaNotaFiscal, DadosDoAnexo } from '../repositories/documentos-do-titulo.js';
import type { ExcessoDaParcela } from '../repositories/excesso-da-parcela.js';
import type { ParcelaExistente } from '../repositories/parcelas.repository.js';
import type {
  DadosDaLinhaDoRateio,
  DadosDaParcela,
  DadosDoTitulo,
} from '../repositories/titulos.repository.js';

export interface EncargosDaParcelaDto {
  readonly multa: string;
  readonly jurosAoMes: string;
  readonly desconto: string;
  readonly descontoAte: string | null;
}

/** Multa e juros acima do limite que alguém aprovou, ou pediu, para a parcela (D72, D74). */
export interface ExcessoDaParcelaDto {
  readonly tetoAprovado: string | null;
  readonly pendente: { readonly solicitacaoId: string; readonly teto: string } | null;
}

export interface ParcelaDto {
  readonly id: string;
  readonly numero: number;
  readonly valor: string;
  readonly valorBaixado: string;
  readonly saldo: string;
  readonly vencimento: string;
  readonly vencida: boolean;
  readonly dataProgramada: string | null;
  readonly contaPrevistaId: string | null;
  readonly status: StatusDaParcela;
  readonly encargos: EncargosDaParcelaDto;
  readonly excesso: ExcessoDaParcelaDto;
  readonly versao: number;
}

/** O que uma baixa pagou de uma parcela deste título, com o que se pode fazer com ela (D78 c, h; D83 n). */
export interface BaixaDoTituloDto {
  /** O id da movimentação; com `parcelaId`, identifica a linha. */
  readonly id: string;
  readonly parcelaId: string;
  readonly contaId: string;
  readonly dataEfetiva: string;
  /** Da alocação neste título, não o valor da movimentação. */
  readonly valorPago: string;
  readonly principal: string;
  readonly multa: string;
  readonly juros: string;
  readonly desconto: string;
  /** O total na conta, com o que ela pagou de outras parcelas e títulos. */
  readonly valorDaMovimentacao: string;
  readonly pagouOutrosTitulos: boolean;
  readonly estornada: boolean;
  readonly conciliada: boolean;
  readonly acoesPermitidas: readonly AcaoDaBaixaNoPainel[];
}

export interface LinhaDoRateioDto {
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
  readonly valor: string;
  readonly percentual: string | null;
}

/** Um anexo ativo do título (S4.8, D58 k). */
export interface AnexoDoTituloDto {
  readonly id: string;
  readonly tipo: TipoDeAnexo;
  readonly arquivo: ArquivoDto;
  /** A baixa (`baixas[].id`) que o comprovante prova; nulo no anexo comum. */
  readonly movimentacaoId: string | null;
  readonly vinculadoEm: string;
  readonly vinculadoPor: string;
}

/** A nota fiscal do título (S4.8, D58 k); visível a quem tem `titulos.ver`, mesmo sem o módulo fiscal. */
export interface NotaFiscalDoTituloDto {
  readonly numero: string;
  readonly emitidaEm: string;
  readonly codigoVerificacao: string | null;
  readonly link: string | null;
  readonly pdfArquivoId: string | null;
  readonly xmlArquivoId: string | null;
  readonly registradaEm: string;
  readonly atualizadaEm: string;
  readonly registradaPor: string;
  readonly versao: number;
}

/** A aprovação do título enquanto vale (S5.4). Pessoas e decisões ficam na central de aprovações. */
export interface AprovacaoDoTituloDto {
  readonly situacao: SituacaoDaAprovacao;
  readonly regra: { readonly id: string; readonly nome: string };
  readonly nivelAtual: number;
  readonly quantidadeDeNiveis: number;
  readonly abertaEm: string;
}

/** O título completo (POST /titulos e, na S4.4, GET /titulos/:id). Dinheiro em string decimal. */
export interface TituloDto {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly pessoa: { readonly id: string; readonly nome: string };
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly linhaDigitavel: string | null;
  readonly competencia: string;
  readonly valorTotal: string;
  readonly valorBaixado: string;
  readonly saldo: string;
  readonly parcelas: readonly ParcelaDto[];
  readonly baixas: readonly BaixaDoTituloDto[];
  readonly rateio: { readonly modo: ModoDoRateio; readonly linhas: readonly LinhaDoRateioDto[] };
  readonly anexos: readonly AnexoDoTituloDto[];
  readonly notaFiscal: NotaFiscalDoTituloDto | null;
  readonly aprovacao: AprovacaoDoTituloDto | null;
  readonly aprovadoEm: string | null;
  readonly cadastroAlterado: boolean;
  readonly canceladoMotivo: string | null;
  readonly criadoPor: string;
  readonly criadoEm: string;
  readonly versao: number;
  readonly acoesPermitidas: readonly AcaoDoTituloNoPainel[];
}

/** Uma parcela que pode ser a mesma obrigação (422 `possivel_duplicidade`). */
export interface ExistenteDto {
  readonly tituloId: string;
  readonly parcelaId: string;
  readonly numero: number;
  readonly valor: string;
  readonly vencimento: string;
  readonly statusDoTitulo: StatusDoTitulo;
  readonly criadoEm: string;
  /** Só com `titulos.ver`. */
  readonly descricao?: string | undefined;
  readonly documentoNumero?: string | null | undefined;
}

export interface PossiveisDuplicidades {
  readonly existentes: readonly ParcelaExistente[];
  readonly haMais: boolean;
}

export interface DetalhesDaDuplicidade {
  readonly existentes: readonly ExistenteDto[];
  readonly haMais: boolean;
}

const somar = (valores: readonly Dinheiro[]): Dinheiro =>
  valores.reduce((soma, valor) => soma.somar(valor), Dinheiro.zero());

/** O que falta baixar; parcela cancelada não deve nada. */
function saldoDa(parcela: DadosDaParcela): Dinheiro {
  return parcela.status === 'cancelada' ? Dinheiro.zero() : parcela.valor.subtrair(parcela.valorBaixado);
}

function excessoParaDto({ tetoAprovado, pendente }: ExcessoDaParcela): ExcessoDaParcelaDto {
  return {
    tetoAprovado: tetoAprovado?.paraDecimal() ?? null,
    pendente:
      pendente === null ? null : { solicitacaoId: pendente.solicitacaoId, teto: pendente.teto.paraDecimal() },
  };
}

function parcelaParaDto(parcela: DadosDaParcela, hoje: DataDeNegocio): ParcelaDto {
  return {
    id: parcela.id,
    numero: parcela.numero,
    valor: parcela.valor.paraDecimal(),
    valorBaixado: parcela.valorBaixado.paraDecimal(),
    saldo: saldoDa(parcela).paraDecimal(),
    vencimento: parcela.vencimento.paraTexto(),
    vencida: estaVencida(parcela, hoje),
    dataProgramada: parcela.dataProgramada?.paraTexto() ?? null,
    contaPrevistaId: parcela.contaPrevistaId,
    status: parcela.status,
    encargos: {
      multa: parcela.multa.paraDecimal(),
      jurosAoMes: parcela.jurosAoMes.paraDecimal(),
      desconto: parcela.desconto.paraDecimal(),
      descontoAte: parcela.descontoAte?.paraTexto() ?? null,
    },
    excesso: excessoParaDto(parcela.excesso),
    versao: parcela.versao,
  };
}

function baixaParaDto(
  baixa: DadosDaBaixaDoTitulo,
  statusDoTitulo: StatusDoTitulo,
  ator: Ator,
): BaixaDoTituloDto {
  const { estornada, conciliada, alocacao } = baixa;
  const { principal, multa, juros, desconto } = alocacao;
  return {
    id: baixa.id,
    parcelaId: baixa.parcelaId,
    contaId: baixa.contaId,
    dataEfetiva: baixa.dataEfetiva.paraTexto(),
    valorPago: valorPagoDa(alocacao).paraDecimal(),
    principal: principal.paraDecimal(),
    multa: multa.paraDecimal(),
    juros: juros.paraDecimal(),
    desconto: desconto.paraDecimal(),
    valorDaMovimentacao: baixa.valorDaMovimentacao.paraDecimal(),
    pagouOutrosTitulos: baixa.pagouOutrosTitulos,
    estornada,
    conciliada,
    acoesPermitidas: acoesDaBaixa({ statusDoTitulo, estornada, conciliada }, ator),
  };
}

function rateioParaDto(linhas: readonly DadosDaLinhaDoRateio[]): TituloDto['rateio'] {
  return {
    modo: modoDoRateio(linhas),
    linhas: linhas.map((linha) => ({
      categoriaId: linha.categoriaId,
      centroDeCustoId: linha.centroDeCustoId,
      valor: linha.valor.paraDecimal(),
      percentual: linha.percentual?.paraDecimal() ?? null,
    })),
  };
}

function anexoParaDto(anexo: DadosDoAnexo): AnexoDoTituloDto {
  return {
    id: anexo.id,
    tipo: anexo.tipo,
    arquivo: arquivoParaDto(anexo.arquivo),
    movimentacaoId: anexo.movimentacaoId,
    vinculadoEm: anexo.vinculadoEm.toISOString(),
    vinculadoPor: anexo.vinculadoPor,
  };
}

function notaParaDto(nota: DadosDaNotaFiscal | null): NotaFiscalDoTituloDto | null {
  if (nota === null) return null;
  return {
    numero: nota.numero,
    emitidaEm: nota.emitidaEm.paraTexto(),
    codigoVerificacao: nota.codigoVerificacao,
    link: nota.link,
    pdfArquivoId: nota.pdfArquivoId,
    xmlArquivoId: nota.xmlArquivoId,
    registradaEm: nota.registradaEm.toISOString(),
    atualizadaEm: nota.atualizadaEm.toISOString(),
    registradaPor: nota.registradaPor,
    versao: nota.versao,
  };
}

function aprovacaoParaDto(dados: DadosDoTitulo): AprovacaoDoTituloDto | null {
  const { aprovacao, status, aprovadoEm } = dados;
  if (aprovacao === null) return null;
  const situacao = situacaoDaAprovacao({ solicitacao: aprovacao.status, titulo: status, aprovadoEm });
  if (situacao === null) return null;
  return {
    situacao,
    regra: { id: aprovacao.regra.id, nome: aprovacao.regra.nome },
    nivelAtual: aprovacao.nivelAtual,
    quantidadeDeNiveis: aprovacao.quantidadeDeNiveis,
    abertaEm: aprovacao.abertaEm.toISOString(),
  };
}

function existenteParaDto(existente: ParcelaExistente, comTexto: boolean): ExistenteDto {
  const base = {
    tituloId: existente.tituloId,
    parcelaId: existente.parcelaId,
    numero: existente.numero,
    valor: existente.valor.paraDecimal(),
    vencimento: existente.vencimento.paraTexto(),
    statusDoTitulo: existente.statusDoTitulo,
    criadoEm: existente.criadoEm.toISOString(),
  };
  if (!comTexto) return base;
  return { ...base, descricao: existente.descricao, documentoNumero: existente.documentoNumero };
}

/** Campo a campo, nunca a linha do banco. `hoje` (fuso da empresa) decide a parcela vencida. */
export class TituloMapper {
  paraDto(dados: DadosDoTitulo, ator: Ator, hoje: DataDeNegocio): TituloDto {
    const { parcelas, dadosDePagamentoMudaram: dadosMudaram } = dados;
    const valorBaixado = somar(parcelas.map((parcela) => parcela.valorBaixado));
    return {
      id: dados.id,
      tipo: dados.tipo,
      status: dados.status,
      pessoa: dados.pessoa,
      descricao: dados.descricao,
      documentoNumero: dados.documentoNumero,
      linhaDigitavel: dados.linhaDigitavel,
      competencia: dados.competencia.paraTexto(),
      valorTotal: dados.valorTotal.paraDecimal(),
      valorBaixado: valorBaixado.paraDecimal(),
      saldo: somar(parcelas.map(saldoDa)).paraDecimal(),
      parcelas: parcelas.map((parcela) => parcelaParaDto(parcela, hoje)),
      baixas: dados.baixas.map((baixa) => baixaParaDto(baixa, dados.status, ator)),
      rateio: rateioParaDto(dados.rateio),
      anexos: dados.anexos.map(anexoParaDto),
      notaFiscal: notaParaDto(dados.notaFiscal),
      aprovacao: aprovacaoParaDto(dados),
      aprovadoEm: dados.aprovadoEm?.toISOString() ?? null,
      cadastroAlterado: cadastroAlterado({ ...dados, dadosMudaram }),
      canceladoMotivo: dados.canceladoMotivo,
      criadoPor: dados.criadoPor,
      criadoEm: dados.criadoEm.toISOString(),
      versao: dados.versao,
      acoesPermitidas: acoesDoTitulo({ status: dados.status, temBaixas: !valorBaixado.ehZero() }, ator),
    };
  }

  /** RN-07b: descrição e número do documento das existentes só para quem tem `titulos.ver`. */
  existentesParaDetalhes(possiveis: PossiveisDuplicidades, ator: Ator): DetalhesDaDuplicidade {
    const comTexto = ator.pode('titulos.ver');
    return {
      existentes: possiveis.existentes.map((existente) => existenteParaDto(existente, comTexto)),
      haMais: possiveis.haMais,
    };
  }
}
