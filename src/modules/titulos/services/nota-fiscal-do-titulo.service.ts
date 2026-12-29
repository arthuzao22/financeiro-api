import type { Ator } from '../../../domain/permissoes/ator.js';
import { planejarNota, type NotaFiscal, type PlanoDaNota } from '../../../domain/titulos/nota-fiscal.js';
import type { Auditor } from '../../../infra/auditoria/auditor.js';
import { ErroConflito } from '../../../shared/errors/index.js';
import type { OrigemRequisicao } from '../../../shared/http/origem.js';
import type { ArquivosService } from '../../arquivos/services/arquivos.service.js';
import type { TituloDto } from '../mappers/titulo.mapper.js';
import type { DadosDaNotaFiscal } from '../repositories/documentos-do-titulo.js';
import type { NotasFiscaisRepository } from '../repositories/notas-fiscais.repository.js';
import type { EntradaRegistrarNotaFiscal } from '../validators/registrar-nota-fiscal.validator.js';
import { traduzindoConflitosDoTitulo } from './conflitos-do-titulo.js';
import type { DocumentoEmCurso, TransacaoDeDocumentos } from './documentos-do-titulo.js';
import { retratoDaNota } from './retratos-dos-documentos.js';

export interface DependenciasDaNotaFiscal {
  readonly transacao: TransacaoDeDocumentos;
  readonly notas: NotasFiscaisRepository;
  /** Fronteira com o módulo de arquivos (D58 d): empresa, confirmação, categoria e formato. */
  readonly arquivos: ArquivosService;
  readonly auditor: Auditor;
  /** UUIDv7 da nota. */
  readonly novoId: () => string;
}

export interface PedidoDeNotaFiscal {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaRegistrarNotaFiscal;
  readonly origem: OrigemRequisicao;
}

/** A gravação em curso: a nota atual travada e o plano. */
interface Gravacao {
  readonly emCurso: DocumentoEmCurso;
  readonly pedido: PedidoDeNotaFiscal;
  readonly atual: DadosDaNotaFiscal | null;
  readonly plano: PlanoDaNota;
}

const ACAO = 'titulo.registrar_nota_fiscal';
const ENTIDADE = 'titulo';

/** Opcional ausente = nulo (D58 k: o PUT substitui a nota inteira). */
function notaDoPedido(entrada: EntradaRegistrarNotaFiscal): NotaFiscal {
  return {
    numero: entrada.numero,
    emitidaEm: entrada.emitidaEm,
    codigoVerificacao: entrada.codigoVerificacao ?? null,
    link: entrada.link ?? null,
    pdfArquivoId: entrada.pdfArquivoId ?? null,
    xmlArquivoId: entrada.xmlArquivoId ?? null,
  };
}

/**
 * D58 (h): `versao` ausente = "ainda não há nota" (se já existe → 409 `estado_alterado` com
 * `detalhes.versao`); presente deve bater com a gravada (senão 409 com a atual; sem nota, 409 sem
 * detalhes).
 */
function exigirVersao(atual: DadosDaNotaFiscal | null, versao: number | undefined): void {
  if (atual === null && versao === undefined) return;
  if (atual === null) throw new ErroConflito('estado_alterado');
  if (atual.versao !== versao) throw new ErroConflito('estado_alterado', { versao: atual.versao });
}

/**
 * Registrar ou corrigir a nota fiscal do título (`PUT /titulos/:id/nota-fiscal`, S4.8, D58; RN-05,
 * RN-18). Título travado (404) → cancelado (422) → nota atual `FOR UPDATE` → versão (409) → emissão
 * depois de hoje (422 `nota_fiscal_data_invalida`) → igual à gravada: devolve sem gravar, auditar nem
 * subir versão → arquivos que mudaram (422: inexistente, não confirmado, categoria `nota_fiscal`,
 * formato) → INSERT (versão 1) ou UPDATE (versão + 1) → auditoria `titulo.registrar_nota_fiscal`.
 * A versão do título não muda. Duas primeiras notas em corrida: o título em fila resolve; o 23505 de
 * `notas_fiscais_titulo_uk`, se vier, vira 409 `estado_alterado`.
 */
export class NotaFiscalDoTituloService {
  constructor(private readonly deps: DependenciasDaNotaFiscal) {}

  async registrar(pedido: PedidoDeNotaFiscal): Promise<TituloDto> {
    return traduzindoConflitosDoTitulo(async () =>
      this.deps.transacao.executar(pedido.ator, pedido.id, async (emCurso) => this.gravar(emCurso, pedido)),
    );
  }

  private async gravar(emCurso: DocumentoEmCurso, pedido: PedidoDeNotaFiscal): Promise<void> {
    const atual = await this.deps.notas.travar(emCurso.tx, emCurso.chave);
    exigirVersao(atual, pedido.entrada.versao);
    const plano = planejarNota(atual, notaDoPedido(pedido.entrada), emCurso.hoje);
    if (plano === null) return;
    const gravacao = { emCurso, pedido, atual, plano };
    await this.conferirArquivos(gravacao);
    await this.aplicar(gravacao);
    await this.auditar(gravacao);
  }

  /** Só os arquivos que entraram ou mudaram, na ordem PDF → XML. */
  private async conferirArquivos({ emCurso, plano }: Gravacao): Promise<void> {
    for (const { arquivoId, campo, mime } of plano.arquivosNovos) {
      await this.deps.arquivos.exigirParaVinculo(emCurso.tx, {
        id: arquivoId,
        organizacaoId: emCurso.chave.organizacaoId,
        categoria: 'nota_fiscal',
        formato: { campo, mimes: [mime] },
      });
    }
  }

  private async aplicar({ emCurso, pedido, atual, plano }: Gravacao): Promise<void> {
    const { tx, chave } = emCurso;
    const registradaPor = pedido.ator.noBanco().usuarioId;
    if (atual === null) {
      await this.deps.notas.inserir(tx, { id: this.deps.novoId(), chave, nota: plano.nota, registradaPor });
      return;
    }
    const correcao = { chave, nota: plano.nota, registradaPor, versaoLida: atual.versao };
    if (!(await this.deps.notas.corrigir(tx, correcao))) {
      throw new ErroConflito('estado_alterado');
    }
  }

  /** D58 (m): antes a nota anterior (ou nada), depois a nova com a versão. */
  private async auditar({ emCurso, pedido, atual, plano }: Gravacao): Promise<void> {
    const { ator, origem } = pedido;
    const versao = atual === null ? 1 : atual.versao + 1;
    await this.deps.auditor.registrar(emCurso.tx, {
      organizacaoId: ator.organizacaoId,
      usuarioId: ator.usuarioId,
      acao: ACAO,
      entidadeTipo: ENTIDADE,
      entidadeId: emCurso.chave.id,
      ...(atual === null ? {} : { antes: retratoDaNota(atual, atual.versao) }),
      depois: retratoDaNota(plano.nota, versao),
      origem,
    });
  }
}
