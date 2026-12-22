import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type { SolicitacaoDeAprovacaoDto } from '../mappers/solicitacao-de-aprovacao.mapper.js';
import type { EntradaAprovarSolicitacao } from '../validators/aprovar-solicitacao.validator.js';
import type { EntradaRejeitarSolicitacao } from '../validators/rejeitar-solicitacao.validator.js';
import { aprovacaoPretendida, rejeicaoPretendida, type DecisaoPretendida } from './decisao-pretendida.js';
import type { ProcessoDaDecisao } from './processo-da-decisao.js';
import { PERMISSAO_DE_APROVAR } from './situacao-da-solicitacao.js';

export interface DependenciasDasDecisoes {
  readonly banco: Banco;
  readonly processo: ProcessoDaDecisao;
  readonly vinculos: VinculosDaEmpresaService;
}

/** Quem decide, qual solicitação e de onde (para a auditoria). */
export interface PedidoDeDecisao<E> {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: E;
  readonly origem: OrigemRequisicao;
}

/**
 * Aprovar e rejeitar (S5.5b; RN-08, RN-09, RN-12, D61 d, D64 n). Uma transação `comTenant`. Travas:
 * título → solicitação → o próprio vínculo; o que decide é lido só depois da trava, em outro comando.
 * Recusas, nesta ordem: 404 → 409 `estado_alterado` → 409 `transicao_invalida` → 403 `sem_permissao`
 * → 403 da segregação (motor) → 422 `justificativa_obrigatoria`. A auditoria é a do executor (RN-18).
 */
export class DecisoesService {
  constructor(private readonly deps: DependenciasDasDecisoes) {}

  async aprovar(pedido: PedidoDeDecisao<EntradaAprovarSolicitacao>): Promise<SolicitacaoDeAprovacaoDto> {
    return this.decidir(pedido, aprovacaoPretendida(pedido.entrada.versao));
  }

  /** Uma rejeição encerra a solicitação, em qualquer nível (RN-12). */
  async rejeitar(pedido: PedidoDeDecisao<EntradaRejeitarSolicitacao>): Promise<SolicitacaoDeAprovacaoDto> {
    const { versao, justificativa } = pedido.entrada;
    return this.decidir(pedido, rejeicaoPretendida(versao, justificativa));
  }

  private async decidir(
    pedido: PedidoDeDecisao<unknown>,
    pretendida: DecisaoPretendida,
  ): Promise<SolicitacaoDeAprovacaoDto> {
    const { ator, id } = pedido;
    const { processo, vinculos } = this.deps;
    const uma = { organizacaoId: ator.organizacaoId, ids: [id] };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      await processo.travar(tx, uma);
      const situacao = (await processo.ler(tx, uma)).get(id);
      if (situacao === undefined) throw new ErroNaoEncontrado('Solicitação de aprovação');
      const pessoa = await vinculos.travarProprio(tx, ator, PERMISSAO_DE_APROVAR);
      const aceita = processo.avaliar(situacao, pessoa, pretendida);
      await processo.gravar(tx, pedido, aceita);
      await processo.conferirCoerencia(tx);
      const [decidida] = await processo.responder(tx, uma, aceita.aprovador);
      if (decidida === undefined) throw new Error('Solicitação decidida sem resposta.');
      return decidida;
    });
  }
}
