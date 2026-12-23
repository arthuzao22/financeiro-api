import {
  alcancePerdido,
  nosQueMudam,
  type MudancaDeLugar,
} from '../../../domain/aprovacoes/alcance-perdido.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Tx } from '../../../infra/db/banco.js';
import type { PublicadorDeEventos } from '../../../infra/transicoes/portas.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import { EVENTO_ALCANCE_REDUZIDO, type PayloadDoAlcanceReduzido } from '../eventos/eventos-de-aprovacoes.js';
import type { RegrasDeAprovacaoRepository } from '../repositories/regras-de-aprovacao.repository.js';
import type { Destino, TitulosNoDestinoRepository } from '../repositories/titulos-no-destino.repository.js';

export interface DependenciasDoAlcance {
  readonly regras: Pick<RegrasDeAprovacaoRepository, 'listar'>;
  readonly titulos: Pick<TitulosNoDestinoRepository, 'listar'>;
  readonly outbox: Pick<PublicadorDeEventos<Tx>, 'publicar'>;
}

/** Categoria ou centro que muda de pai, com a árvore já travada por quem chama. */
export interface MudancaDoDestino extends MudancaDeLugar {
  readonly ator: Ator;
  readonly destino: Destino;
  /** A versão com que ele fica: identifica o aviso. */
  readonly versao: number;
}

const CONDICOES = { categoria: 'categoriaIds', centro_custo: 'centroDeCustoIds' } as const;

/** O administrador da empresa, mesmo com o módulo desligado, ou quem recebeu a permissão das regras. */
const podeTirarDoAlcance = (ator: Ator): boolean =>
  ator.papel === 'admin_empresa' || ator.pode('aprovacoes.configurar');

/**
 * Mover categoria ou centro de custo muda o que as regras de aprovação cobrem, sem ninguém tocar nelas
 * (P-49, D68). Na transação de quem move, antes de gravar.
 */
export class AlcanceDasRegrasService {
  constructor(private readonly deps: DependenciasDoAlcance) {}

  /**
   * Título aguardando ou rejeitado que sai do alcance: só quem administra pode mover (422
   * `titulo_em_aprovacao_no_destino`). Se ele moveu, ou se uma regra ativa perde alcance mesmo sem
   * título, publica o aviso aos outros administradores.
   */
  async conferirMudanca(tx: Tx, mudanca: MudancaDoDestino): Promise<void> {
    const semRegraAtiva = await this.perdidosPelasAtivas(tx, mudanca);
    const temTitulo = await this.tiraTituloDoAlcance(tx, mudanca, semRegraAtiva);
    if (temTitulo && !podeTirarDoAlcance(mudanca.ator)) throw new ErroRegra('titulo_em_aprovacao_no_destino');
    if (temTitulo || semRegraAtiva.size > 0) await this.publicar(tx, mudanca);
  }

  private async perdidosPelasAtivas(tx: Tx, mudanca: MudancaDoDestino): Promise<ReadonlySet<string>> {
    const { ator, destino } = mudanca;
    const regras = await this.deps.regras.listar(tx, { organizacaoId: ator.organizacaoId });
    const ativas = regras.filter((regra) => regra.ativo);
    return new Set(ativas.flatMap((regra) => alcancePerdido(regra[CONDICOES[destino]], mudanca)));
  }

  /**
   * Conta a regra ativa de hoje e a da última solicitação do título, como era ao abrir: ela pode ter
   * sido mudada ou desativada depois, e é com ela que o reenvio compara (D67 d).
   */
  private async tiraTituloDoAlcance(
    tx: Tx,
    mudanca: MudancaDoDestino,
    semRegraAtiva: ReadonlySet<string>,
  ): Promise<boolean> {
    const { organizacaoId } = mudanca.ator;
    const busca = { organizacaoId, ids: nosQueMudam(mudanca) };
    const titulos = await this.deps.titulos.listar(tx, mudanca.destino, busca);
    return titulos.some(
      ({ destinoId, citadosPelaRegra }) =>
        semRegraAtiva.has(destinoId) || alcancePerdido(citadosPelaRegra, mudanca).includes(destinoId),
    );
  }

  private async publicar(tx: Tx, { ator, destino, id, versao }: MudancaDoDestino): Promise<void> {
    const payload: PayloadDoAlcanceReduzido = { autorId: ator.usuarioId, versao };
    await this.deps.outbox.publicar(tx, {
      organizacaoId: ator.organizacaoId,
      tipo: EVENTO_ALCANCE_REDUZIDO,
      agregadoTipo: destino,
      agregadoId: id,
      payload,
    });
  }
}
