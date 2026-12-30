import type { Tx } from '../../../infra/db/banco.js';
import { ErroConflito, ErroRegra } from '../../../shared/errors/index.js';
import { apararJustificativa } from '../../../shared/validators/justificativa.js';
import type { LivroAConciliarService } from '../../movimentacoes/services/livro-a-conciliar.service.js';
import type { ImportacaoDesfeitaDto, ImportacaoDto } from '../mappers/importacao.mapper.js';
import type { ImportacoesRepository } from '../repositories/importacoes.repository.js';
import type { LinhasDesfeitasRepository } from '../repositories/linhas-desfeitas.repository.js';
import type { EntradaDescartarImportacao } from '../validators/descartar-importacao.validator.js';
import type { EntradaDesfazerImportacao } from '../validators/desfazer-importacao.validator.js';
import type { AcoesDaPessoa, ImportacaoTravada, PedidoNaImportacao } from './acoes-da-pessoa.js';
import { contextoDaImportacao } from './contexto-da-importacao.js';

export interface DependenciasDaDesistencia {
  readonly acoes: AcoesDaPessoa;
  readonly importacoes: Pick<ImportacoesRepository, 'abertaDaConta'>;
  readonly desfeitas: LinhasDesfeitasRepository;
  readonly livro: Pick<LivroAConciliarService, 'soltasDaImportacao'>;
}

/** Desistir de uma importação (S7.4): descartar antes de confirmar, desfazer depois (D97). */
export class DesistenciaDaImportacaoService {
  constructor(private readonly deps: DependenciasDaDesistencia) {}

  /** Também a vencida e a de conta inativa. O job que terminar depois não grava nada. */
  async descartar(pedido: PedidoNaImportacao<EntradaDescartarImportacao>): Promise<ImportacaoDto> {
    const { acoes } = this.deps;
    return acoes.comTrava(pedido, async (tx, travada) => {
      await acoes.mudar(tx, pedido, { acao: 'descartar', contexto: contextoDaImportacao(travada) });
      return acoes.dto(tx, travada, pedido.ator);
    });
  }

  /**
   * Sempre inteira: o banco anula todas as linhas dela. Com lançamento solto, 422 `importacao_com_lancamento`:
   * reimportado o arquivo, o mesmo dinheiro poderia ser lançado de novo. Com outra aberta na conta, mesmo vencida, 409
   * `importacao_em_andamento` com `detalhes.importacaoId`: a prévia dela contou com estas linhas.
   */
  async desfazer(pedido: PedidoNaImportacao<EntradaDesfazerImportacao>): Promise<ImportacaoDesfeitaDto> {
    const { acoes, desfeitas } = this.deps;
    const { ator, entrada } = pedido;
    return acoes.comTrava(pedido, async (tx, travada) => {
      const contexto = { ...contextoDaImportacao(travada), temLancamentoSolto: false, temOutraAberta: false };
      acoes.conferir(pedido, travada, { acao: 'desfazer', contexto });
      await this.recusarLancamentoSolto(tx, travada);
      await this.recusarOutraAberta(tx, travada);
      await acoes.mudar(tx, pedido, {
        acao: 'desfazer',
        contexto,
        justificativa: entrada.justificativa,
        campos: {
          desfeita_por: ator.usuarioId,
          justificativa_desfazer: apararJustificativa(entrada.justificativa),
        },
      });
      const linhasAnuladas = await desfeitas.contar(tx, travada.chave);
      const reimportar = await desfeitas.aReimportar(tx, travada.chave);
      return { ...(await acoes.dto(tx, travada, ator)), linhasAnuladas, reimportar };
    });
  }

  /** Com a conta já travada: conciliar, estornar e lançar pela linha esperam por ela. */
  private async recusarLancamentoSolto(tx: Tx, { chave, importacao }: ImportacaoTravada): Promise<void> {
    const { id: importacaoId, organizacaoId } = chave;
    const { contaId } = importacao;
    const soltas = await this.deps.livro.soltasDaImportacao(tx, { organizacaoId, contaId, importacaoId });
    if (soltas.quantidade > 0) throw new ErroRegra('importacao_com_lancamento', { ...soltas });
  }

  private async recusarOutraAberta(tx: Tx, { chave, importacao }: ImportacaoTravada): Promise<void> {
    const { organizacaoId } = chave;
    const aberta = await this.deps.importacoes.abertaDaConta(tx, organizacaoId, importacao.contaId);
    if (aberta !== null) throw new ErroConflito('importacao_em_andamento', { importacaoId: aberta.id });
  }
}
