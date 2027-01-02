import type { Ator } from '../../../domain/permissoes/ator.js';
import { encargosAGravar } from '../../../domain/recorrencias/encargos-da-recorrencia.js';
import { conferirRecorrenciaNova } from '../../../domain/recorrencias/recorrencia-nova.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { RegistradorDeAuditoria } from '../../../infra/transicoes/portas.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ConferenciaDeReferenciasService } from '../../titulos/services/conferencia-de-referencias.service.js';
import type { RecorrenciaDto, RecorrenciaMapper } from '../mappers/recorrencia.mapper.js';
import type { ChaveDaRecorrencia } from '../repositories/recorrencias.repository.js';
import type { EntradaCriarRecorrencia } from '../validators/criar-recorrencia.validator.js';
import type {
  LeituraDeRecorrencias,
  RecorrenciaCompleta,
  RepositoriosDaRecorrencia,
} from './leitura-de-recorrencias.js';
import type { PedidoDeGeracao } from './pedido-de-geracao.js';
import { retratoDaCriacao } from './retratos-da-recorrencia.js';
import type { VisaoDeRecorrencias } from './visao-de-recorrencias.js';

export interface DependenciasDasRecorrencias extends RepositoriosDaRecorrencia {
  readonly banco: Banco;
  readonly leitura: LeituraDeRecorrencias;
  readonly referencias: Pick<ConferenciaDeReferenciasService, 'conferir'>;
  readonly visao: VisaoDeRecorrencias;
  /** Gera na hora, em segundo plano, o que a escrita deixou no prazo (D117 i). */
  readonly geracao: Pick<PedidoDeGeracao, 'pedir'>;
  readonly mapper: RecorrenciaMapper;
  readonly auditor: RegistradorDeAuditoria<Tx>;
  readonly novoId: () => string;
}

export interface PedidoDeCriacao {
  readonly ator: Ator;
  readonly entrada: EntradaCriarRecorrencia;
  readonly origem: OrigemRequisicao;
}

/**
 * Recorrências da empresa ativa (S8.3, D117). Criar não gera título nem abre aprovação: quem gera é
 * o worker, logo depois se a data já está no prazo.
 * Recusas (422), nesta ordem: início, datas, rateio, encargos e referências.
 */
export class RecorrenciasService {
  constructor(private readonly deps: DependenciasDasRecorrencias) {}

  async criar(pedido: PedidoDeCriacao): Promise<RecorrenciaDto> {
    return this.deps.banco.comTenant(pedido.ator.noBanco(), async (tx) => {
      const { ator, entrada } = pedido;
      const { organizacaoId } = ator;
      const visao = await this.deps.visao.de(tx, ator);
      conferirRecorrenciaNova(entrada, visao.hoje);
      const { pessoaId, rateio, contaPrevistaId } = entrada;
      await this.deps.referencias.conferir(tx, { organizacaoId, pessoaId, rateio, contaPrevistaId });
      const chave = { organizacaoId, id: this.deps.novoId() };
      await this.gravar(tx, chave, pedido);
      const dados = await this.reler(tx, chave);
      await this.auditar(tx, pedido, dados);
      await this.deps.geracao.pedir(tx, dados, visao);
      return this.deps.mapper.paraDto(dados, visao);
    });
  }

  /** A recorrência primeiro: o banco trava a linha dela a cada parte. */
  private async gravar(tx: Tx, chave: ChaveDaRecorrencia, { ator, entrada }: PedidoDeCriacao): Promise<void> {
    const { usuarioId: criadoPor } = ator.noBanco();
    const { inicio, valor } = entrada;
    const encargos = encargosAGravar(entrada.encargos);
    await this.deps.recorrencias.inserir(tx, { ...entrada, ...chave, encargos, criadoPor });
    await this.deps.rateios.inserirLote(tx, chave, entrada.rateio);
    await this.deps.valores.inserir(tx, {
      id: this.deps.novoId(),
      organizacaoId: chave.organizacaoId,
      recorrenciaId: chave.id,
      valor,
      vigenteDesde: inicio,
      criadoPor,
    });
  }

  private async reler(tx: Tx, chave: ChaveDaRecorrencia): Promise<RecorrenciaCompleta> {
    const dados = await this.deps.leitura.completa(tx, chave);
    if (dados === null) throw new Error('Recorrência recém-gravada não encontrada na mesma transação.');
    return dados;
  }

  private async auditar(
    tx: Tx,
    { ator, origem }: PedidoDeCriacao,
    dados: RecorrenciaCompleta,
  ): Promise<void> {
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: 'recorrencia.criar',
      entidadeTipo: 'recorrencia',
      entidadeId: dados.id,
      depois: retratoDaCriacao(dados),
      origem,
    });
  }
}
