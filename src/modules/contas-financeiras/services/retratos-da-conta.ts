import {
  CAMPOS_PROTEGIDOS_PELO_USO,
  type CampoProtegidoPeloUso,
} from '../../../domain/contas-financeiras/politica-da-conta.js';
import type { DadoAuditado } from '../../../infra/auditoria/auditor.js';
import type { CamposDaConta, DadosDaConta } from '../repositories/contas.repository.js';

export type Retrato = Readonly<Record<string, DadoAuditado>>;

/** Campos que mudam juntos na auditoria do PATCH: o que se compara e o que se retrata. */
export interface GrupoDeCampos {
  muda(atual: CamposDaConta, novo: CamposDaConta): boolean;
  retrato(dados: DadosDaConta): Retrato;
}

const mesmoTrio = (a: CamposDaConta, b: CamposDaConta): boolean =>
  a.bancoCodigo === b.bancoCodigo && a.agencia === b.agencia && a.conta === b.conta;

/**
 * Nome; o par saldo inicial × data de corte (sempre com o `saldoAtual`, D48 b); o tipo com o trio
 * (D48 f). `agencia` e `conta` saem `[redigido]` pelo `Auditor`; `bancoCodigo` fica legível.
 */
const GRUPOS: readonly GrupoDeCampos[] = [
  {
    muda: (a, b) => a.nome !== b.nome,
    retrato: (d) => ({ nome: d.campos.nome }),
  },
  {
    muda: (a, b) => !a.saldoInicial.igual(b.saldoInicial) || !a.dataSaldoInicial.igual(b.dataSaldoInicial),
    retrato: (d) => ({
      saldoInicial: d.campos.saldoInicial.paraDecimal(),
      dataSaldoInicial: d.campos.dataSaldoInicial.paraTexto(),
      saldoAtual: d.saldoAtual.paraDecimal(),
    }),
  },
  {
    muda: (a, b) => a.tipo !== b.tipo || !mesmoTrio(a, b),
    retrato: (d) => ({
      tipo: d.campos.tipo,
      bancoCodigo: d.campos.bancoCodigo,
      agencia: d.campos.agencia,
      conta: d.campos.conta,
    }),
  },
];

/** Como cada campo protegido pelo uso (D48 c) muda. */
const MUDANCA_PROTEGIDA: Readonly<
  Record<CampoProtegidoPeloUso, (a: CamposDaConta, b: CamposDaConta) => boolean>
> = {
  tipo: (a, b) => a.tipo !== b.tipo,
  saldoInicial: (a, b) => !a.saldoInicial.igual(b.saldoInicial),
  dataSaldoInicial: (a, b) => !a.dataSaldoInicial.igual(b.dataSaldoInicial),
};

export function gruposQueMudam(atual: CamposDaConta, novo: CamposDaConta): readonly GrupoDeCampos[] {
  return GRUPOS.filter((grupo) => grupo.muda(atual, novo));
}

export function protegidosQueMudam(atual: CamposDaConta, novo: CamposDaConta): CampoProtegidoPeloUso[] {
  return CAMPOS_PROTEGIDOS_PELO_USO.filter((campo) => MUDANCA_PROTEGIDA[campo](atual, novo));
}

/** Os grupos que mudaram e a `versao`. */
export function retratoDaAlteracao(dados: DadosDaConta, grupos: readonly GrupoDeCampos[]): Retrato {
  const campos = grupos.reduce<Retrato>((retrato, grupo) => ({ ...retrato, ...grupo.retrato(dados) }), {});
  return { ...campos, versao: dados.versao };
}

/** A conta inteira (criação). */
export function retratoCompleto(dados: DadosDaConta): Retrato {
  return { ...retratoDaAlteracao(dados, GRUPOS), ativo: dados.ativo };
}
