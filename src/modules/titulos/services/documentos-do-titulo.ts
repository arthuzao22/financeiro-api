import type { Ator } from '../../../domain/permissoes/ator.js';
import { aceitaDocumentos } from '../../../domain/titulos/acoes-do-titulo.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado, ErroRegra } from '../../../shared/errors/index.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type { TituloDto, TituloMapper } from '../mappers/titulo.mapper.js';
import type { ChaveDoTitulo, TitulosRepository } from '../repositories/titulos.repository.js';

/** O que as escritas de anexos e de nota fiscal compartilham. */
export interface DependenciasDosDocumentos {
  readonly banco: Banco;
  readonly titulos: TitulosRepository;
  readonly fuso: FusoDaEmpresaRepository;
  readonly mapper: TituloMapper;
  readonly agora: () => Date;
}

/** Uma escrita de documento dentro da transação, com o título já travado. */
export interface DocumentoEmCurso {
  readonly tx: Tx;
  readonly chave: ChaveDoTitulo;
  readonly hoje: DataDeNegocio;
}

/**
 * A transação comum de anexar, desvincular e registrar a nota (S4.8, D58 g, h, l): título travado
 * `FOR NO KEY UPDATE` antes de tudo (404; a mesma fila das edições, do cancelamento e das baixas)
 * → 422 `titulo_cancelado` (RN-05: cancelado é final) → hoje da empresa → a escrita → o título
 * relido. Nada aqui sobe a `versao` do título.
 */
export class TransacaoDeDocumentos {
  constructor(private readonly deps: DependenciasDosDocumentos) {}

  async executar(
    ator: Ator,
    tituloId: string,
    escrita: (emCurso: DocumentoEmCurso) => Promise<void>,
  ): Promise<TituloDto> {
    const { banco, fuso, agora } = this.deps;
    return banco.comTenant(ator.noBanco(), async (tx) => {
      const chave = { organizacaoId: ator.organizacaoId, id: tituloId };
      await this.travar(tx, chave);
      const hoje = DataDeNegocio.hoje(agora(), await fuso.ler(tx, ator.organizacaoId));
      await escrita({ tx, chave, hoje });
      const dados = await this.deps.titulos.obterCompleto(tx, chave);
      if (dados === null) throw new Error('Título travado não encontrado na mesma transação.');
      return this.deps.mapper.paraDto(dados, ator, hoje);
    });
  }

  private async travar(tx: Tx, chave: ChaveDoTitulo): Promise<void> {
    const travado = await this.deps.titulos.travar(tx, chave);
    if (travado === null) throw new ErroNaoEncontrado('Título');
    if (!aceitaDocumentos(travado.status)) throw new ErroRegra('titulo_cancelado');
  }
}
