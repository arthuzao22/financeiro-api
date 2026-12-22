import type { CampoSensivel } from '../../../domain/titulos/campos-sensiveis.js';
import { modoDoRateio } from '../../../domain/titulos/rateio.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { SituacaoNaAlcada } from '../../aprovacoes/services/alcada.service.js';
import type { PossiveisDuplicidades } from '../mappers/titulo.mapper.js';
import type { DadosDaParcela, DadosDoTitulo } from '../repositories/titulos.repository.js';

export type Retrato = Readonly<Record<string, DadoAuditado>>;

function retratoDaParcela(parcela: DadosDaParcela): Retrato {
  return {
    id: parcela.id,
    numero: parcela.numero,
    valor: parcela.valor.paraDecimal(),
    vencimento: parcela.vencimento.paraTexto(),
    contaPrevistaId: parcela.contaPrevistaId,
    multa: parcela.multa.paraDecimal(),
    jurosAoMes: parcela.jurosAoMes.paraDecimal(),
    desconto: parcela.desconto.paraDecimal(),
    descontoAte: parcela.descontoAte?.paraTexto() ?? null,
  };
}

function retratoDoRateio(dados: DadosDoTitulo): Retrato {
  return {
    modo: modoDoRateio(dados.rateio),
    linhas: dados.rateio.map((linha) => ({
      categoriaId: linha.categoriaId,
      natureza: linha.natureza,
      centroDeCustoId: linha.centroDeCustoId,
      valor: linha.valor.paraDecimal(),
      percentual: linha.percentual?.paraDecimal() ?? null,
    })),
  };
}

/** Como a alçada foi resolvida; nula = regras não consultadas, e a auditoria não afirma nada. */
const retratoDaAlcada = (alcada: SituacaoNaAlcada | null): Retrato => (alcada === null ? {} : { alcada });

export interface ConferenciasDaCriacao {
  readonly confirmouDuplicidade: boolean;
  readonly alcada: SituacaoNaAlcada | null;
}

/** `titulo.criar` (D52): o título inteiro como gravado, com a natureza de cada categoria (D52 c). */
export function retratoDaCriacao(
  dados: DadosDoTitulo,
  { confirmouDuplicidade, alcada }: ConferenciasDaCriacao,
): Retrato {
  return {
    tipo: dados.tipo,
    status: dados.status,
    pessoaId: dados.pessoa.id,
    descricao: dados.descricao,
    documentoNumero: dados.documentoNumero,
    linhaDigitavel: dados.linhaDigitavel,
    competencia: dados.competencia.paraTexto(),
    valorTotal: dados.valorTotal.paraDecimal(),
    versao: dados.versao,
    confirmouDuplicidade,
    ...retratoDaAlcada(alcada),
    parcelas: dados.parcelas.map(retratoDaParcela),
    rateio: retratoDoRateio(dados),
  };
}

/** `titulo.confirmar_duplicidade` (RN-07b, D52 h): a justificativa e as existentes no momento. */
export function retratoDaConfirmacao(justificativa: string, possiveis: PossiveisDuplicidades): Retrato {
  return {
    justificativa,
    existentes: possiveis.existentes.map((existente) => ({
      tituloId: existente.tituloId,
      parcelaId: existente.parcelaId,
      numero: existente.numero,
      valor: existente.valor.paraDecimal(),
      vencimento: existente.vencimento.paraTexto(),
    })),
    haMais: possiveis.haMais,
  };
}

/** Cada grupo da auditoria da edição: entra quando o retrato muda (precedente: contas). */
const GRUPOS_DA_EDICAO: Readonly<Record<string, (dados: DadosDoTitulo) => DadoAuditado>> = {
  pessoaId: (dados) => dados.pessoa.id,
  descricao: (dados) => dados.descricao,
  documentoNumero: (dados) => dados.documentoNumero,
  linhaDigitavel: (dados) => dados.linhaDigitavel,
  competencia: (dados) => dados.competencia.paraTexto(),
  valorTotal: (dados) => dados.valorTotal.paraDecimal(),
  // Some quando a edição desfaz a aprovação (RN-10).
  aprovadoEm: (dados) => dados.aprovadoEm?.toISOString() ?? null,
  // A lista completa das não canceladas sempre que alguma mudou, entrou ou saiu.
  parcelas: (dados) =>
    dados.parcelas.filter((parcela) => parcela.status !== 'cancelada').map(retratoDaParcela),
  // O rateio completo, com a natureza de cada categoria, sempre que mudou.
  rateio: retratoDoRateio,
};

/** A edição gravada (D54): o título antes e depois, mais o que só o `depois` leva. */
export interface EdicaoGravada {
  readonly antes: DadosDoTitulo;
  readonly depois: DadosDoTitulo;
  readonly parcelasCanceladas: readonly string[];
  readonly confirmouDuplicidade: boolean;
  /** Vazia = edição não sensível. */
  readonly camposSensiveis: readonly CampoSensivel[];
  /** A da edição (RN-17), exigida ou não; nula se não veio. */
  readonly justificativa: string | null;
  readonly alcada: SituacaoNaAlcada | null;
}

/** Só o que se aplica: a edição não sensível continua com o retrato curto. */
function retratoDaAprovacao({ camposSensiveis, justificativa, alcada }: EdicaoGravada): Retrato {
  return {
    ...(camposSensiveis.length === 0 ? {} : { camposSensiveis }),
    ...(justificativa === null ? {} : { justificativa }),
    ...retratoDaAlcada(alcada),
  };
}

type Grupo = readonly [string, (dados: DadosDoTitulo) => DadoAuditado];

function retratoDosGrupos(grupos: readonly Grupo[], dados: DadosDoTitulo): Retrato {
  return Object.fromEntries(grupos.map(([grupo, retrato]) => [grupo, retrato(dados)]));
}

/**
 * `titulo.editar` (D54): só os grupos que mudaram, antes e depois, e a `versao` sempre; o `depois`
 * leva também `parcelasCanceladas` (ids), `confirmouDuplicidade` e, quando há, `camposSensiveis`,
 * `justificativa` e `alcada` (só se as regras foram consultadas).
 */
export function retratoDaEdicao(edicao: EdicaoGravada): {
  readonly antes: Retrato;
  readonly depois: Retrato;
} {
  const { antes, depois } = edicao;
  const grupos = Object.entries(GRUPOS_DA_EDICAO).filter(
    ([, retrato]) => JSON.stringify(retrato(antes)) !== JSON.stringify(retrato(depois)),
  );
  return {
    antes: { ...retratoDosGrupos(grupos, antes), versao: antes.versao },
    depois: {
      ...retratoDosGrupos(grupos, depois),
      versao: depois.versao,
      parcelasCanceladas: [...edicao.parcelasCanceladas],
      confirmouDuplicidade: edicao.confirmouDuplicidade,
      ...retratoDaAprovacao(edicao),
    },
  };
}
