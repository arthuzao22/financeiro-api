import { z } from 'zod';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type {
  RecorrenciaDto,
  RecorrenciaMapper,
  ResumoDaRecorrenciaDto,
} from '../mappers/recorrencia.mapper.js';
import type { EntradaListarRecorrencias } from '../validators/listar-recorrencias.validator.js';
import type { LeituraDeRecorrencias } from './leitura-de-recorrencias.js';

export interface DependenciasDaConsulta {
  readonly banco: Banco;
  readonly leitura: LeituraDeRecorrencias;
  readonly mapper: RecorrenciaMapper;
}

/** A lista anda pelo id (UUIDv7), da mais nova à mais antiga. */
const cursor = new CursorTipado(z.object({ id: UuidSchema }).strict());

/** Leitura das recorrências da empresa ativa; não é auditada, como a dos títulos (D53 l). */
export class ConsultaDeRecorrenciasService {
  constructor(private readonly deps: DependenciasDaConsulta) {}

  async listar(ator: Ator, entrada: EntradaListarRecorrencias): Promise<Pagina<ResumoDaRecorrenciaDto>> {
    const aposId = entrada.cursor === undefined ? null : cursor.decodificar(entrada.cursor).id;
    const lidas = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.leitura.pagina(tx, {
        organizacaoId: ator.organizacaoId,
        filtros: entrada,
        aposId,
        quantas: entrada.limite + 1,
      }),
    );
    const pagina = lidas.slice(0, entrada.limite);
    const ultima = pagina.at(-1);
    const temMais = lidas.length > entrada.limite && ultima !== undefined;
    return {
      itens: pagina.map((dados) => this.deps.mapper.resumoParaDto(dados)),
      proximoCursor: temMais ? cursor.codificar({ id: ultima.id }) : null,
    };
  }

  /** 404 se não existe ou é de outra empresa. */
  async obter(ator: Ator, id: string): Promise<RecorrenciaDto> {
    const chave = { organizacaoId: ator.organizacaoId, id };
    const dados = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.leitura.completa(tx, chave),
    );
    if (dados === null) throw new ErroNaoEncontrado('Recorrência');
    return this.deps.mapper.paraDto(dados);
  }
}
