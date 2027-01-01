import { paresQueMudaram } from '../../../domain/conciliacao/pares-da-sugestao.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroRegra } from '../../../shared/errors/index.js';
import type { ContasParaConciliarService } from '../../contas-financeiras/services/contas-para-conciliar.service.js';
import type { LinhasPendentesService } from '../../extratos/services/linhas-pendentes.service.js';
import type { ConciliacaoDto } from '../mappers/conciliacao.mapper.js';
import type { AjusteDasConsultasRepository } from '../../../infra/db/ajuste-das-consultas.repository.js';
import type { ConciliacoesRepository } from '../repositories/conciliacoes.repository.js';
import type { EntradaAceitarSugestoes } from '../validators/aceitar-sugestoes.validator.js';
import {
  type AvaliacaoDasSugestoes,
  DURACAO_DA_AVALIACAO_MS,
  type LeituraDasSugestoes,
  NUM_RETRATO_SO,
} from './avaliacao-das-sugestoes.js';
import type { LigacaoDaConciliacao, PedidoDePares } from './ligacao-da-conciliacao.js';
import { traduzindoRecusasDaConciliacao } from './recusas-da-conciliacao.js';

export interface DependenciasDoAceite {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly ajuste: Pick<AjusteDasConsultasRepository, 'preparar'>;
  readonly contas: Pick<ContasParaConciliarService, 'exigirAtiva'>;
  readonly extrato: Pick<LinhasPendentesService, 'pendentesPorId'>;
  readonly avaliacao: Pick<AvaliacaoDasSugestoes, 'ler' | 'pontuar'>;
  readonly ligacao: Pick<LigacaoDaConciliacao, 'ligarPares'>;
  readonly conciliacoes: Pick<ConciliacoesRepository, 'conferir'>;
}

/** Quase toda a espera é por quem está com a conta. */
const DURACAO_DA_GRAVACAO_MS = 15_000;

/**
 * Aceita sugestões em lote (S7.7c; RN-19, RN-20), tudo ou nada: uma conciliação por par, só dos que o servidor
 * ainda considera `alta`. Duas transações: a primeira só lê e recalcula, como o `GET`, porque numa conta grande
 * isso leva segundos e prenderia a conta; a segunda trava, relê o que pode ter mudado e grava. Um lançamento igual
 * que entrou entre as duas não é visto: é como ter aceitado um instante antes.
 */
export class AceiteDeSugestoesService {
  constructor(private readonly deps: DependenciasDoAceite) {}

  async aceitar(pedido: PedidoDePares): Promise<ConciliacaoDto[]> {
    const { banco, avaliacao } = this.deps;
    const { ator, entrada } = pedido;
    const leitura = await banco.comTenant(
      ator.noBanco(),
      async (tx) => this.ler(tx, ator.organizacaoId, entrada),
      NUM_RETRATO_SO,
    );
    const pares = paresQueMudaram(entrada.pares, avaliacao.pontuar(leitura));
    if (pares.length > 0) throw new ErroRegra('sugestao_mudou', { pares });
    return this.gravar(pedido);
  }

  /** A linha que não coube nos limites, ou não está mais pendente, fica de fora: o par dela sai na recusa. */
  private async ler(
    tx: Tx,
    organizacaoId: string,
    { contaId, pares }: EntradaAceitarSugestoes,
  ): Promise<LeituraDasSugestoes> {
    const { ajuste, contas, extrato, avaliacao } = this.deps;
    await ajuste.preparar(tx, DURACAO_DA_AVALIACAO_MS);
    await contas.exigirAtiva(tx, { organizacaoId, id: contaId });
    const conta = { organizacaoId, contaId };
    const linhaIds = pares.map(({ linhaId }) => linhaId);
    return avaliacao.ler(tx, conta, await extrato.pendentesPorId(tx, conta, linhaIds));
  }

  private async gravar(pedido: PedidoDePares): Promise<ConciliacaoDto[]> {
    const { banco, ligacao, conciliacoes } = this.deps;
    return traduzindoRecusasDaConciliacao(async () =>
      banco.comTenant(
        pedido.ator.noBanco(),
        async (tx) => {
          const conciliadas = await ligacao.ligarPares(tx, pedido);
          await conciliacoes.conferir(tx);
          return conciliadas;
        },
        { timeoutMs: DURACAO_DA_GRAVACAO_MS },
      ),
    );
  }
}
