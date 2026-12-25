import type { CategoriaArquivo } from '../../../domain/arquivos/politica-de-arquivos.js';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { TipoDeAnexo } from '../../../domain/titulos/anexos-do-titulo.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Tx } from '../../../infra/db/banco.js';
import { ErroConflito, ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ArquivosService } from '../../arquivos/services/arquivos.service.js';
import type { AnexoAtivo, AnexosRepository } from '../repositories/anexos.repository.js';
import type { ChaveDoTitulo } from '../repositories/titulos.repository.js';
import { retratoDoAnexo, type AnexoAuditado } from './retratos-dos-documentos.js';

export interface DependenciasDoVinculo {
  readonly anexos: Pick<AnexosRepository, 'ativoDoArquivo' | 'inserir' | 'desvincular'>;
  /** Fronteira com o módulo de arquivos (D58 d): empresa, confirmação e categoria. */
  readonly arquivos: Pick<ArquivosService, 'exigirParaVinculo'>;
  readonly auditor: Pick<Auditor, 'registrar'>;
  /** UUIDv7 do anexo. */
  readonly novoId: () => string;
}

export interface ArquivoAVincular {
  readonly chave: ChaveDoTitulo;
  readonly arquivoId: string;
  readonly categoria: Extract<CategoriaArquivo, 'anexo_titulo' | 'anexo_baixa'>;
}

/** Quem mexe no anexo e de qual título. */
export interface AcaoNoAnexo {
  readonly ator: Ator;
  readonly origem: OrigemRequisicao;
  readonly chave: ChaveDoTitulo;
}

export interface AnexoAGravar extends AcaoNoAnexo {
  readonly arquivoId: string;
  readonly tipo: TipoDeAnexo;
  readonly movimentacaoId: string | null;
}

export interface AnexoADesfazer extends AcaoNoAnexo {
  readonly anexo: AnexoAtivo;
}

/** D58 (m): a ação e o lado do retrato (`depois` ao anexar, `antes` ao desvincular). */
interface Auditoria {
  readonly acao: 'titulo.anexar' | 'titulo.desvincular_anexo';
  readonly lado: 'antes' | 'depois';
  readonly anexo: AnexoAuditado;
}

const ENTIDADE = 'titulo';

/**
 * Ligar e desligar um arquivo do título (D58, D74 i), igual no anexo comum e no comprovante da baixa. Sempre
 * na transação de quem chama, com o título já travado; estado, permissão e teto ficam com quem chama.
 */
export class VinculoDeAnexo {
  constructor(private readonly deps: DependenciasDoVinculo) {}

  /** Arquivo da empresa, confirmado e da categoria (422) → ainda não ativo no título (409). Só lê. */
  async conferir(tx: Tx, { chave, arquivoId, categoria }: ArquivoAVincular): Promise<void> {
    const { organizacaoId } = chave;
    await this.deps.arquivos.exigirParaVinculo(tx, { id: arquivoId, organizacaoId, categoria });
    const existente = await this.deps.anexos.ativoDoArquivo(tx, chave, arquivoId);
    if (existente !== null) throw new ErroConflito('anexo_ja_vinculado', { anexoId: existente });
  }

  async gravar(tx: Tx, novo: AnexoAGravar): Promise<void> {
    const { chave, arquivoId, tipo, movimentacaoId, ator } = novo;
    const id = this.deps.novoId();
    const vinculadoPor = ator.noBanco().usuarioId;
    await this.deps.anexos.inserir(tx, { id, chave, arquivoId, tipo, movimentacaoId, vinculadoPor });
    const anexo = { anexoId: id, arquivoId, tipo, movimentacaoId };
    await this.auditar(tx, novo, { acao: 'titulo.anexar', lado: 'depois', anexo });
  }

  /** Nada é apagado (RN-05); 404 se outro pedido desvinculou antes. */
  async desfazer(tx: Tx, desfeito: AnexoADesfazer): Promise<void> {
    const { chave, ator, anexo: ativo } = desfeito;
    const desvinculadoPor = ator.noBanco().usuarioId;
    if (!(await this.deps.anexos.desvincular(tx, { chave, anexoId: ativo.id, desvinculadoPor }))) {
      throw new ErroNaoEncontrado('Anexo');
    }
    const { id: anexoId, arquivoId, tipo, movimentacaoId } = ativo;
    const anexo = { anexoId, arquivoId, tipo, movimentacaoId };
    await this.auditar(tx, desfeito, { acao: 'titulo.desvincular_anexo', lado: 'antes', anexo });
  }

  /** D58 (m): entidade `titulo`, na mesma transação (RN-18). */
  private async auditar(
    tx: Tx,
    { ator, origem, chave }: AcaoNoAnexo,
    { acao, lado, anexo }: Auditoria,
  ): Promise<void> {
    await this.deps.auditor.registrar(tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao,
      entidadeTipo: ENTIDADE,
      entidadeId: chave.id,
      [lado]: retratoDoAnexo(anexo),
      origem,
    });
  }
}
