import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco } from '../../../infra/db/banco.js';
import { AppError, ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type {
  PessoaDaEmpresa,
  VinculosDaEmpresaService,
} from '../../equipe/services/vinculos-da-empresa.service.js';
import type { SolicitacaoDeAprovacaoDto } from '../mappers/solicitacao-de-aprovacao.mapper.js';
import type { EntradaAprovarEmLote, ItemDoLote } from '../validators/aprovar-em-lote.validator.js';
import type { DecisaoAceita, SituacaoTravada } from './decisao-aceita.js';
import { aprovacaoPretendida } from './decisao-pretendida.js';
import { exigirQuePossa, type ProcessoDaDecisao } from './processo-da-decisao.js';
import { PERMISSAO_DE_APROVAR } from './situacao-da-solicitacao.js';

export interface DependenciasDoLote {
  readonly banco: Banco;
  readonly processo: ProcessoDaDecisao;
  readonly vinculos: VinculosDaEmpresaService;
}

export interface PedidoDeLote {
  readonly ator: Ator;
  readonly entrada: EntradaAprovarEmLote;
  readonly origem: OrigemRequisicao;
}

/** O que o cliente lê em `detalhes.recusados`. */
export interface ItemRecusado {
  readonly id: string;
  /** O código que a aprovação individual daria. */
  readonly codigo: string;
  /** A atual da solicitação, só com `estado_alterado`. */
  readonly versao?: number;
}

type Avaliacao = { readonly aceita: DecisaoAceita } | { readonly recusado: ItemRecusado };

/** Com a espera pelas travas: 50 itens levam cerca de 1 s no banco local; o padrão do Prisma é 5 s. */
export const TIMEOUT_DO_LOTE_MS = 15_000;

/**
 * Aprovar em lote (S5.5d; RN-08, RN-09, RN-18, D65 c). Uma transação, tudo ou nada. Travas, antes da
 * primeira escrita: todos os títulos → todas as solicitações → o próprio vínculo. Quem perdeu a permissão
 * recebe um 403 só; as outras recusas saem juntas no 422 `lote_recusado`, na ordem do corpo.
 */
export class DecisoesEmLoteService {
  constructor(private readonly deps: DependenciasDoLote) {}

  async aprovar(pedido: PedidoDeLote): Promise<SolicitacaoDeAprovacaoDto[]> {
    const { ator, entrada } = pedido;
    const { banco, processo, vinculos } = this.deps;
    const todas = { organizacaoId: ator.organizacaoId, ids: entrada.itens.map((item) => item.id) };
    return banco.comTenant(
      ator.noBanco(),
      async (tx) => {
        await processo.travar(tx, todas);
        const situacoes = await processo.ler(tx, todas);
        const pessoa = exigirQuePossa(await vinculos.travarProprio(tx, ator, PERMISSAO_DE_APROVAR));
        const aceitas = this.avaliar(entrada.itens, situacoes, pessoa);
        for (const aceita of aceitas) await processo.gravar(tx, pedido, aceita);
        await processo.conferirCoerencia(tx);
        return processo.responder(tx, todas, pessoa);
      },
      { timeoutMs: TIMEOUT_DO_LOTE_MS },
    );
  }

  /** Confere todos antes de gravar o primeiro. */
  private avaliar(
    itens: readonly ItemDoLote[],
    situacoes: ReadonlyMap<string, SituacaoTravada>,
    pessoa: PessoaDaEmpresa,
  ): DecisaoAceita[] {
    const avaliacoes = itens.map((item) => this.avaliarItem(item, situacoes.get(item.id), pessoa));
    const recusados = avaliacoes.flatMap((avaliacao) =>
      'recusado' in avaliacao ? [avaliacao.recusado] : [],
    );
    if (recusados.length > 0) throw new ErroRegra('lote_recusado', { recusados });
    return avaliacoes.flatMap((avaliacao) => ('aceita' in avaliacao ? [avaliacao.aceita] : []));
  }

  /** Só a recusa de negócio vira item; erro inesperado derruba o lote. */
  private avaliarItem(
    { id, versao }: ItemDoLote,
    situacao: SituacaoTravada | undefined,
    pessoa: PessoaDaEmpresa,
  ): Avaliacao {
    if (situacao === undefined) return { recusado: { id, codigo: 'nao_encontrado' } };
    try {
      return { aceita: this.deps.processo.avaliar(situacao, pessoa, aprovacaoPretendida(versao)) };
    } catch (erro) {
      if (!(erro instanceof AppError)) throw erro;
      const { codigo } = erro;
      const atual = codigo === 'estado_alterado' ? { versao: situacao.solicitacao.versao } : {};
      return { recusado: { id, codigo, ...atual } };
    }
  }
}
