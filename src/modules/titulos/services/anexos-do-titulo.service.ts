import { exigirEspacoParaAnexo } from '../../../domain/titulos/anexos-do-titulo.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import { ErroConflito, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ArquivosService } from '../../arquivos/services/arquivos.service.js';
import type { TituloDto } from '../mappers/titulo.mapper.js';
import type { AnexosRepository } from '../repositories/anexos.repository.js';
import type { EntradaAnexarArquivo } from '../validators/anexar-arquivo.validator.js';
import { traduzindoConflitosDoTitulo } from './conflitos-do-titulo.js';
import type { DocumentoEmCurso, TransacaoDeDocumentos } from './documentos-do-titulo.js';
import { retratoDoAnexo, type AnexoAuditado } from './retratos-dos-documentos.js';

export interface DependenciasDosAnexos {
  readonly transacao: TransacaoDeDocumentos;
  readonly anexos: AnexosRepository;
  /** Fronteira com o módulo de arquivos (D58 d): empresa, confirmação e categoria. */
  readonly arquivos: ArquivosService;
  readonly auditor: Auditor;
  /** UUIDv7 do anexo. */
  readonly novoId: () => string;
}

export interface PedidoDeAnexo {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaAnexarArquivo;
  readonly origem: OrigemRequisicao;
}

export interface PedidoDeDesvinculo {
  readonly ator: Ator;
  readonly id: string;
  readonly anexoId: string;
  readonly origem: OrigemRequisicao;
}

/** D58 (m): a ação e o lado do retrato (`depois` ao anexar, `antes` ao desvincular). */
interface Auditoria {
  readonly acao: 'titulo.anexar' | 'titulo.desvincular_anexo';
  readonly lado: 'antes' | 'depois';
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
  readonly anexo: AnexoAuditado;
}

const ENTIDADE = 'titulo';

/**
 * Anexos do título (S4.8, D58; RN-05, RN-18). Anexar: título travado (404) → cancelado (422) →
 * arquivo da empresa, confirmado e `anexo_titulo` (422) → já vinculado (409 `anexo_ja_vinculado`
 * com `detalhes.anexoId`) → teto de 50 ativos (422) → INSERT → auditoria `titulo.anexar`.
 * Desvincular: título (404) → cancelado (422) → anexo ativo deste título (404) → UPDATE (nada é
 * apagado) → auditoria `titulo.desvincular_anexo`. Os dois devolvem o título relido; sem outbox.
 */
export class AnexosDoTituloService {
  constructor(private readonly deps: DependenciasDosAnexos) {}

  async anexar(pedido: PedidoDeAnexo): Promise<TituloDto> {
    return traduzindoConflitosDoTitulo(async () =>
      this.deps.transacao.executar(pedido.ator, pedido.id, async (emCurso) => this.vincular(emCurso, pedido)),
    );
  }

  async desvincular(pedido: PedidoDeDesvinculo): Promise<TituloDto> {
    return this.deps.transacao.executar(pedido.ator, pedido.id, async (emCurso) =>
      this.tirar(emCurso, pedido),
    );
  }

  private async vincular(emCurso: DocumentoEmCurso, pedido: PedidoDeAnexo): Promise<void> {
    const { tx, chave } = emCurso;
    const { arquivoId, tipo } = pedido.entrada;
    const { anexos } = this.deps;
    await this.deps.arquivos.exigirParaVinculo(tx, {
      id: arquivoId,
      organizacaoId: chave.organizacaoId,
      categoria: 'anexo_titulo',
    });
    const existente = await anexos.ativoDoArquivo(tx, chave, arquivoId);
    if (existente !== null) throw new ErroConflito('anexo_ja_vinculado', { anexoId: existente });
    exigirEspacoParaAnexo(await anexos.contarAtivos(tx, chave));
    const anexoId = this.deps.novoId();
    const vinculadoPor = pedido.ator.noBanco().usuarioId;
    await anexos.inserir(tx, { id: anexoId, chave, arquivoId, tipo, vinculadoPor });
    const anexo = { anexoId, arquivoId, tipo };
    await this.auditar(emCurso, { ...pedido, acao: 'titulo.anexar', lado: 'depois', anexo });
  }

  private async tirar(emCurso: DocumentoEmCurso, pedido: PedidoDeDesvinculo): Promise<void> {
    const { tx, chave } = emCurso;
    const ativo = await this.deps.anexos.travarAtivo(tx, chave, pedido.anexoId);
    if (ativo === null) throw new ErroNaoEncontrado('Anexo');
    const desvinculadoPor = pedido.ator.noBanco().usuarioId;
    if (!(await this.deps.anexos.desvincular(tx, { chave, anexoId: ativo.id, desvinculadoPor }))) {
      throw new ErroNaoEncontrado('Anexo');
    }
    const anexo = { anexoId: ativo.id, arquivoId: ativo.arquivoId, tipo: ativo.tipo };
    await this.auditar(emCurso, { ...pedido, acao: 'titulo.desvincular_anexo', lado: 'antes', anexo });
  }

  /** D58 (m): entidade `titulo`, na mesma transação (RN-18). */
  private async auditar(emCurso: DocumentoEmCurso, auditoria: Auditoria): Promise<void> {
    const { acao, lado, ator, origem, anexo } = auditoria;
    await this.deps.auditor.registrar(emCurso.tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao,
      entidadeTipo: ENTIDADE,
      entidadeId: emCurso.chave.id,
      [lado]: retratoDoAnexo(anexo),
      origem,
    });
  }
}
