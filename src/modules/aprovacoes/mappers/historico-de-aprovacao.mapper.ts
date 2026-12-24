import type { MotorDeAprovacao } from '../../../domain/aprovacoes/motor-de-aprovacao.js';
import type { DadosDoNivel } from '../../../domain/aprovacoes/nivel.js';
import type { StatusDaSolicitacao } from '../../../domain/aprovacoes/solicitacao-aprovacao.maquina.js';
import type {
  DecisaoRegistrada,
  SolicitacaoEmDecisao,
} from '../../../domain/aprovacoes/solicitacao-em-decisao.js';
import type { Papel } from '../../../domain/permissoes/catalogo.js';
import type { SolicitacaoDoHistorico } from '../repositories/central-de-aprovacoes.repository.js';
import type { MotivoDaSolicitacao } from '../repositories/solicitacoes.repository.js';
import { excessoDto, type ExcessoDto } from './excesso.mapper.js';
import {
  acoesNaSolicitacao,
  type AcaoDaSolicitacaoNoPainel,
  type LeitorDaSolicitacao,
} from './solicitacao-de-aprovacao.mapper.js';

export interface SolicitacaoHistorica extends SolicitacaoDoHistorico {
  /** Só a pendente: as encerradas não têm o que decidir. */
  readonly emDecisao: SolicitacaoEmDecisao | null;
}

export interface QuemLeOHistorico {
  readonly leitor: LeitorDaSolicitacao;
  /** Nome por id de quem tem vínculo; `null` no convidado. */
  readonly nomes: ReadonlyMap<string, string | null>;
}

export interface PessoaDoHistoricoDto {
  readonly id: string;
  /** `null` quando a empresa não enxerga a pessoa (só convidada). */
  readonly nome: string | null;
}

export interface NivelDoHistoricoDto {
  readonly ordem: number;
  readonly aprovacoesMinimas: number;
  readonly papel: Papel | null;
  readonly usuarios: readonly PessoaDoHistoricoDto[];
}

export interface DecisaoDoHistoricoDto {
  readonly nivel: number;
  readonly pessoa: PessoaDoHistoricoDto;
  readonly decisao: DecisaoRegistrada['decisao'];
  readonly justificativa: string | null;
  readonly decididaEm: string;
}

/** Uma solicitação no histórico do título. Na dispensa sem regra (D61 f), `regra` e `nivelAtual` são `null`. */
export interface SolicitacaoDoHistoricoDto {
  readonly id: string;
  readonly versao: number;
  readonly numero: number;
  readonly status: StatusDaSolicitacao;
  readonly motivo: MotivoDaSolicitacao;
  readonly regra: { readonly id: string; readonly nome: string } | null;
  readonly nivelAtual: number | null;
  readonly niveis: readonly NivelDoHistoricoDto[];
  readonly decisoes: readonly DecisaoDoHistoricoDto[];
  readonly abertaEm: string;
  /** `null` na aprovação do título. */
  readonly excesso: ExcessoDto | null;
  readonly acoesPermitidas: readonly AcaoDaSolicitacaoNoPainel[];
}

type Nomes = QuemLeOHistorico['nomes'];

const pessoaDto = (id: string, nomes: Nomes): PessoaDoHistoricoDto => ({ id, nome: nomes.get(id) ?? null });

function nivelDto(nivel: DadosDoNivel, nomes: Nomes): NivelDoHistoricoDto {
  const { ordem, aprovacoesMinimas, papel, usuarioIds } = nivel;
  return { ordem, aprovacoesMinimas, papel, usuarios: usuarioIds.map((id) => pessoaDto(id, nomes)) };
}

function decisoesDto({ decisoes }: SolicitacaoDoHistorico, nomes: Nomes): DecisaoDoHistoricoDto[] {
  return decisoes.map(({ nivel, usuarioId, decisao, justificativa, decididaEm }) => ({
    nivel,
    pessoa: pessoaDto(usuarioId, nomes),
    decisao,
    justificativa,
    decididaEm,
  }));
}

/** Campo a campo; de pessoa, só id e nome. */
export class HistoricoDeAprovacaoMapper {
  constructor(private readonly motor: MotorDeAprovacao) {}

  paraDto(historica: SolicitacaoHistorica, { leitor, nomes }: QuemLeOHistorico): SolicitacaoDoHistoricoDto {
    const { numero, solicitacao, emDecisao } = historica;
    const { id, versao, status, motivo, alcada, abertaEm } = solicitacao;
    return {
      id,
      versao,
      numero,
      status,
      motivo,
      regra: alcada === null ? null : { id: alcada.regra.id, nome: alcada.regra.nome },
      nivelAtual: alcada?.nivelAtual ?? null,
      niveis: alcada?.niveis.map((nivel) => nivelDto(nivel, nomes)) ?? [],
      decisoes: decisoesDto(historica, nomes),
      abertaEm: abertaEm.toISOString(),
      excesso: excessoDto(solicitacao.excesso),
      acoesPermitidas: emDecisao === null ? [] : acoesNaSolicitacao(this.motor, emDecisao, leitor),
    };
  }
}
