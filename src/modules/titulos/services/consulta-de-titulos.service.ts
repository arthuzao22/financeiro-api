import { z } from 'zod';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type { FusoDaEmpresaRepository } from '../../organizacoes/repositories/fuso-da-empresa.repository.js';
import type {
  ResumoDoTituloDto,
  ResumoDoTituloMapper,
  TotaisDosTitulosDto,
} from '../mappers/resumo-do-titulo.mapper.js';
import type { TituloDto, TituloMapper } from '../mappers/titulo.mapper.js';
import type { ListagemDeTitulosRepository } from '../repositories/listagem-de-titulos.repository.js';
import type { TitulosRepository } from '../repositories/titulos.repository.js';
import type { FiltrosDosTitulos } from '../validators/filtros-dos-titulos.js';
import type { EntradaListarTitulos } from '../validators/listar-titulos.validator.js';

export interface DependenciasConsultaDeTitulos {
  readonly banco: Banco;
  readonly listagem: ListagemDeTitulosRepository;
  readonly titulos: TitulosRepository;
  readonly fuso: FusoDaEmpresaRepository;
  readonly resumo: ResumoDoTituloMapper;
  readonly mapper: TituloMapper;
  readonly agora: () => Date;
}

/** D53 (a): a lista anda pelo id (UUIDv7), do mais novo ao mais antigo. */
const cursor = new CursorTipado(z.object({ id: UuidSchema }).strict());

/**
 * Leitura de títulos da empresa ativa (`docs/03` S4.4, D53): lista, totais e detalhe. Uma
 * transação `comTenant` por pedido; o "hoje" vem do fuso da empresa (vencida, vencidos). Leituras
 * não são auditadas (D53 l). Título de outra empresa → 404 (o RLS e o `WHERE` não o enxergam).
 */
export class ConsultaDeTitulosService {
  constructor(private readonly deps: DependenciasConsultaDeTitulos) {}

  async listar(ator: Ator, entrada: EntradaListarTitulos): Promise<Pagina<ResumoDoTituloDto>> {
    const aposId = entrada.cursor === undefined ? null : cursor.decodificar(entrada.cursor).id;
    const linhas = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.listagem.listar(tx, {
        organizacaoId: ator.organizacaoId,
        filtros: entrada,
        hoje: await this.hoje(tx, ator),
        quantos: entrada.limite + 1,
        aposId,
      }),
    );
    const pagina = linhas.slice(0, entrada.limite);
    const ultimo = pagina.at(-1);
    const temMais = linhas.length > entrada.limite && ultimo !== undefined;
    return {
      itens: pagina.map((dados) => this.deps.resumo.paraDto(dados, ator)),
      proximoCursor: temMais ? cursor.codificar({ id: ultimo.id }) : null,
    };
  }

  /** Os mesmos filtros da lista, sem paginação (D53 h). */
  async totais(ator: Ator, filtros: FiltrosDosTitulos): Promise<TotaisDosTitulosDto> {
    const totais = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.listagem.totais(tx, {
        organizacaoId: ator.organizacaoId,
        filtros,
        hoje: await this.hoje(tx, ator),
      }),
    );
    return this.deps.resumo.totaisParaDto(totais);
  }

  /** O título completo, o mesmo DTO da criação (S4.3). */
  async obter(ator: Ator, id: string): Promise<TituloDto> {
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const dados = await this.deps.titulos.obterCompleto(tx, { organizacaoId: ator.organizacaoId, id });
      if (dados === null) throw new ErroNaoEncontrado('Título');
      return this.deps.mapper.paraDto(dados, ator, await this.hoje(tx, ator));
    });
  }

  private async hoje(tx: Tx, ator: Ator): Promise<DataDeNegocio> {
    return DataDeNegocio.hoje(this.deps.agora(), await this.deps.fuso.ler(tx, ator.organizacaoId));
  }
}
