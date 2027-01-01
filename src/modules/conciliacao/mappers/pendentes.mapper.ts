import type { ContaDaEmpresa } from '../../contas-financeiras/services/contas-para-conciliar.service.js';
import type { PendentesDoExtrato } from '../../extratos/services/pendentes-do-extrato.service.js';
import type { PendentesDaConta } from '../../movimentacoes/services/situacao-na-conciliacao.service.js';

export interface PendentesDaContaDto {
  readonly contaId: string;
  readonly ativa: boolean;
  /** `null`: a conta não tem linha de extrato. */
  readonly periodo: { readonly inicio: string; readonly fim: string } | null;
  readonly linhasPendentes: number;
}

/** `GET /conciliacao/pendentes`. */
export interface PendentesDto {
  readonly linhasPendentes: number;
  readonly emContasInativas: { readonly linhasPendentes: number };
  readonly contas: readonly PendentesDaContaDto[];
}

export interface PendentesDaContaNoLivroDto {
  readonly contaId: string;
  readonly ativa: boolean;
  readonly movimentacoesPendentes: number;
  readonly nascidasDoExtrato: number;
}

/** `GET /conciliacao/pendentes/livro`. */
export interface PendentesNoLivroDto {
  readonly movimentacoesPendentes: number;
  readonly nascidasDoExtrato: number;
  readonly emContasInativas: { readonly movimentacoesPendentes: number };
  readonly contas: readonly PendentesDaContaNoLivroDto[];
}

const somar = <T>(itens: readonly T[], quanto: (item: T) => number): number =>
  itens.reduce((total, item) => total + quanto(item), 0);

const linhasDa = ({ linhasPendentes }: PendentesDaContaDto): number => linhasPendentes;
const movimentacoesDa = (conta: PendentesDaContaNoLivroDto): number => conta.movimentacoesPendentes;

/** Todas as contas, na ordem em que vieram, também as zeradas. Os totais de cima são só das ativas. */
export class PendentesMapper {
  doExtrato(contas: readonly ContaDaEmpresa[], { linhas, periodos }: PendentesDoExtrato): PendentesDto {
    const porConta = contas.map(({ id, ativa }) => ({
      contaId: id,
      ativa,
      periodo: periodos.get(id) ?? null,
      linhasPendentes: linhas.get(id) ?? 0,
    }));
    const ativas = porConta.filter(({ ativa }) => ativa);
    const inativas = porConta.filter(({ ativa }) => !ativa);
    return {
      linhasPendentes: somar(ativas, linhasDa),
      emContasInativas: { linhasPendentes: somar(inativas, linhasDa) },
      contas: porConta,
    };
  }

  doLivro(contas: readonly ContaDaEmpresa[], pendentes: readonly PendentesDaConta[]): PendentesNoLivroDto {
    const contagens = new Map(pendentes.map((conta) => [conta.contaId, conta]));
    const porConta = contas.map(({ id, ativa }) => ({
      contaId: id,
      ativa,
      movimentacoesPendentes: contagens.get(id)?.pendentes ?? 0,
      nascidasDoExtrato: contagens.get(id)?.nascidasDoExtrato ?? 0,
    }));
    const ativas = porConta.filter(({ ativa }) => ativa);
    const inativas = porConta.filter(({ ativa }) => !ativa);
    return {
      movimentacoesPendentes: somar(ativas, movimentacoesDa),
      nascidasDoExtrato: somar(ativas, ({ nascidasDoExtrato }) => nascidasDoExtrato),
      emContasInativas: { movimentacoesPendentes: somar(inativas, movimentacoesDa) },
      contas: porConta,
    };
  }
}
