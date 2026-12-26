import type { Tx } from '../../../infra/db/banco.js';
import { nomeNoAviso } from '../../../shared/texto/nome-no-aviso.js';
import type {
  PessoaNaEmpresa,
  VinculosDaEmpresaService,
} from '../../equipe/services/vinculos-da-empresa.service.js';
import type { NotificacoesService } from '../../notificacoes/services/notificacoes.service.js';
import type {
  CentralDeAprovacoesRepository,
  SolicitacaoParaAvisos,
} from '../repositories/central-de-aprovacoes.repository.js';
import type { ChaveDaSolicitacao } from '../repositories/solicitacoes.repository.js';
import {
  emDecisao,
  MODULOS_COM_PENDENTE,
  PERMISSAO_DE_APROVAR,
} from '../services/situacao-da-solicitacao.js';
import type {
  AvisoDeAprovacao,
  ContextoDoAviso,
  Gatilho,
  PendenteEmDecisao,
  PessoaDoAviso,
} from './aviso-de-aprovacao.js';

export interface DependenciasDoGravador {
  readonly central: Pick<CentralDeAprovacoesRepository, 'paraAvisos'>;
  readonly vinculos: Pick<VinculosDaEmpresaService, 'naEmpresa'>;
  readonly notificacoes: Pick<NotificacoesService, 'notificar'>;
}

/** A solicitação lida e as pessoas da mesma empresa. */
export interface SituacaoDoAviso {
  readonly organizacaoId: string;
  readonly lida: SolicitacaoParaAvisos;
  readonly pessoas: readonly PessoaNaEmpresa[];
  readonly gatilho: Gatilho;
}

const PERMISSAO_DE_VER = 'titulos.ver';

function pendenteDe(lida: SolicitacaoParaAvisos): PendenteEmDecisao | null {
  const { status } = lida.solicitacao;
  return status === 'pendente' ? { ...emDecisao(lida), status } : null;
}

function pessoaDe(pessoa: PessoaNaEmpresa): PessoaDoAviso {
  return { usuarioId: pessoa.usuarioId, podeVer: pessoa.pode(PERMISSAO_DE_VER) };
}

/** `null` sem vínculo com a empresa. */
function quemE(id: string | undefined, pessoas: readonly PessoaNaEmpresa[]): PessoaDoAviso | null {
  return pessoas.filter(({ usuarioId }) => usuarioId === id).map(pessoaDe)[0] ?? null;
}

/** O número da parcela é o de agora: ela pode ter sido renumerada depois do pedido. */
function alvoDe({ solicitacao: { excesso }, titulo }: SolicitacaoParaAvisos): string {
  const nome = nomeNoAviso(titulo.descricao);
  return excesso === null ? nome : `parcela ${String(excesso.parcela.numero)} do título ${nome}`;
}

function contextoDe({ lida, pessoas, gatilho }: SituacaoDoAviso): ContextoDoAviso {
  const { id, tituloId, excesso } = lida.solicitacao;
  const { descricao, criadorId } = lida.titulo;
  return {
    gatilho,
    solicitacaoId: id,
    titulo: { id: tituloId, descricao },
    alvo: alvoDe(lida),
    emDecisao: pendenteDe(lida),
    aprovadores: pessoas.filter((pessoa) => pessoa.pode(PERMISSAO_DE_APROVAR)),
    administradores: pessoas
      .filter(({ administrador }) => administrador)
      .map((pessoa) => ({
        ...pessoaDe(pessoa),
        veriaSeReativado: pessoa.poderiaSeReativado(PERMISSAO_DE_VER),
      })),
    criador: quemE(criadorId, pessoas),
    solicitante: quemE(excesso?.solicitantesIds.at(-1), pessoas),
    tetoDerrubado: excesso !== null && excesso.tetoDerrubadoEm !== null,
  };
}

/**
 * Lê uma solicitação e grava os avisos dela, na transação de quem chama (`comSistema`): serve ao destino do
 * outbox (S5.6c) e à conferência diária (S5.6e). Tudo filtra a empresa: o RLS não separa as empresas aqui.
 */
export class GravadorDeAvisos {
  constructor(private readonly deps: DependenciasDoGravador) {}

  /** `null` se a solicitação não é desta empresa. */
  async ler(tx: Tx, chave: ChaveDaSolicitacao): Promise<SolicitacaoParaAvisos | null> {
    return this.deps.central.paraAvisos(tx, chave);
  }

  async pessoas(tx: Tx, organizacaoId: string): Promise<PessoaNaEmpresa[]> {
    return this.deps.vinculos.naEmpresa(tx, { organizacaoId, modulos: MODULOS_COM_PENDENTE });
  }

  /** Na ordem dada; o que não cabe, ou não tem para quem ir, não grava. */
  async gravar(tx: Tx, situacao: SituacaoDoAviso, avisos: readonly AvisoDeAprovacao[]): Promise<void> {
    const { organizacaoId } = situacao;
    const contexto = contextoDe(situacao);
    for (const { usuarioIds, aviso } of avisos.flatMap((tipo) => tipo.montar(contexto) ?? [])) {
      if (usuarioIds.length > 0) {
        await this.deps.notificacoes.notificar(tx, { organizacaoId, usuarioIds }, aviso);
      }
    }
  }
}
