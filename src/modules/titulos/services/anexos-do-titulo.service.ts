import type { Ator } from '../../../domain/permissoes/ator.js';
import {
  exigirEspacoParaAnexo,
  exigirEspacoParaComprovante,
} from '../../../domain/titulos/anexos-do-titulo.js';
import { ErroNaoEncontrado, ErroPermissao, ErroRegra } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { TituloDto } from '../mappers/titulo.mapper.js';
import type { AnexosRepository } from '../repositories/anexos.repository.js';
import type { EntradaAnexarArquivo } from '../validators/anexar-arquivo.validator.js';
import { traduzindoConflitosDoTitulo } from './conflitos-do-titulo.js';
import type { DocumentoEmCurso, TransacaoDeDocumentos } from './documentos-do-titulo.js';
import type { VinculoDeAnexo } from './vinculo-de-anexo.js';

export interface DependenciasDosAnexos {
  readonly transacao: TransacaoDeDocumentos;
  readonly anexos: Pick<
    AnexosRepository,
    'contarAtivos' | 'contarComprovantes' | 'pagouOTitulo' | 'travarAtivo'
  >;
  readonly vinculo: VinculoDeAnexo;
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

/** D78 (c): mexer no comprovante de uma baixa já feita pede também a permissão de baixar. */
function exigirPermissaoDaBaixa(ator: Ator, movimentacaoId: string | null): void {
  if (movimentacaoId === null || ator.pode('baixas.registrar')) return;
  throw new ErroPermissao('sem_permissao', { permissao: 'baixas.registrar' });
}

/**
 * Anexos do título (S4.8, D58; S6.4f2, D78; RN-05, RN-18). Anexar: no comprovante de baixa,
 * `baixas.registrar` (403) → título travado (404) → cancelado (422) → a baixa é deste título (422
 * `baixa_inexistente`) → arquivo (422) → já vinculado (409) → teto (422) → INSERT → auditoria. Desvincular:
 * título (404) → cancelado (422) → anexo ativo deste título (404) → no comprovante de baixa,
 * `baixas.registrar` (403) → UPDATE (nada é apagado) → auditoria. Os dois devolvem o título relido.
 */
export class AnexosDoTituloService {
  constructor(private readonly deps: DependenciasDosAnexos) {}

  async anexar(pedido: PedidoDeAnexo): Promise<TituloDto> {
    exigirPermissaoDaBaixa(pedido.ator, pedido.entrada.movimentacaoId ?? null);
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
    const { ator, origem, entrada } = pedido;
    const { arquivoId, tipo, movimentacaoId = null } = entrada;
    await this.exigirBaixaDoTitulo(emCurso, movimentacaoId);
    const categoria = movimentacaoId === null ? 'anexo_titulo' : 'anexo_baixa';
    await this.deps.vinculo.conferir(tx, { chave, arquivoId, categoria });
    await this.exigirEspaco(emCurso, movimentacaoId);
    await this.deps.vinculo.gravar(tx, { ator, origem, chave, arquivoId, tipo, movimentacaoId });
  }

  /** Uma resposta só para inexistente, de outra empresa ou título, estorno e transferência. */
  private async exigirBaixaDoTitulo(
    { tx, chave }: DocumentoEmCurso,
    movimentacaoId: string | null,
  ): Promise<void> {
    if (movimentacaoId === null || (await this.deps.anexos.pagouOTitulo(tx, { chave, movimentacaoId }))) {
      return;
    }
    throw new ErroRegra('baixa_inexistente', { movimentacaoId });
  }

  /** D78 (e): o comprovante conta na baixa dele, e o anexo comum, no título. */
  private async exigirEspaco({ tx, chave }: DocumentoEmCurso, movimentacaoId: string | null): Promise<void> {
    const { anexos } = this.deps;
    if (movimentacaoId === null) {
      exigirEspacoParaAnexo(await anexos.contarAtivos(tx, chave));
      return;
    }
    exigirEspacoParaComprovante(await anexos.contarComprovantes(tx, { chave, movimentacaoId }));
  }

  private async tirar(emCurso: DocumentoEmCurso, pedido: PedidoDeDesvinculo): Promise<void> {
    const { tx, chave } = emCurso;
    const { ator, origem, anexoId } = pedido;
    const anexo = await this.deps.anexos.travarAtivo(tx, chave, anexoId);
    if (anexo === null) throw new ErroNaoEncontrado('Anexo');
    exigirPermissaoDaBaixa(ator, anexo.movimentacaoId);
    await this.deps.vinculo.desfazer(tx, { ator, origem, chave, anexo });
  }
}
