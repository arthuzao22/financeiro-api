import { z } from 'zod';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import { DataSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type {
  RecorrenciaDto,
  RecorrenciaMapper,
  ResumoDaRecorrenciaDto,
  TituloGeradoDto,
} from '../mappers/recorrencia.mapper.js';
import type { RecorrenciaGeracoesRepository } from '../repositories/recorrencia-geracoes.repository.js';
import type { RecorrenciasRepository } from '../repositories/recorrencias.repository.js';
import type { EntradaListarRecorrencias } from '../validators/listar-recorrencias.validator.js';
import type { EntradaListarTitulosGerados } from '../validators/listar-titulos-gerados.validator.js';
import type { LeituraDeRecorrencias } from './leitura-de-recorrencias.js';
import type { VisaoDeRecorrencias } from './visao-de-recorrencias.js';

export interface DependenciasDaConsulta {
  readonly banco: Banco;
  readonly leitura: LeituraDeRecorrencias;
  readonly recorrencias: RecorrenciasRepository;
  readonly geracoes: RecorrenciaGeracoesRepository;
  readonly visao: VisaoDeRecorrencias;
  readonly mapper: RecorrenciaMapper;
}

/** A lista anda pelo id (UUIDv7), da mais nova à mais antiga. */
const cursor = new CursorTipado(z.object({ id: UuidSchema }).strict());

/** Os títulos gerados andam pela data, da mais nova à mais antiga; uma data gera um só. */
const cursorDosGerados = new CursorTipado(z.object({ data: DataSchema }).strict());

/** Leitura das recorrências da empresa ativa; não é auditada, como a dos títulos (D53 l). */
export class ConsultaDeRecorrenciasService {
  constructor(private readonly deps: DependenciasDaConsulta) {}

  async listar(ator: Ator, entrada: EntradaListarRecorrencias): Promise<Pagina<ResumoDaRecorrenciaDto>> {
    const aposId = entrada.cursor === undefined ? null : cursor.decodificar(entrada.cursor).id;
    const consulta = {
      organizacaoId: ator.organizacaoId,
      filtros: entrada,
      aposId,
      quantas: entrada.limite + 1,
    };
    const { lidas, visao } = await this.deps.banco.comTenant(ator.noBanco(), async (tx) => ({
      lidas: await this.deps.leitura.pagina(tx, consulta),
      visao: await this.deps.visao.de(tx, ator),
    }));
    const pagina = lidas.slice(0, entrada.limite);
    const ultima = pagina.at(-1);
    const temMais = lidas.length > entrada.limite && ultima !== undefined;
    return {
      itens: pagina.map((dados) => this.deps.mapper.resumoParaDto(dados, visao)),
      proximoCursor: temMais ? cursor.codificar({ id: ultima.id }) : null,
    };
  }

  /** 404 se não existe ou é de outra empresa. */
  async obter(ator: Ator, id: string): Promise<RecorrenciaDto> {
    const chave = { organizacaoId: ator.organizacaoId, id };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const dados = await this.deps.leitura.completa(tx, chave);
      if (dados === null) throw new ErroNaoEncontrado('Recorrência');
      return this.deps.mapper.paraDto(dados, await this.deps.visao.de(tx, ator));
    });
  }

  /** Todos os que ela gerou, inclusive cancelados (D119 h); 404 como em `obter`. */
  async listarTitulos(
    ator: Ator,
    id: string,
    entrada: EntradaListarTitulosGerados,
  ): Promise<Pagina<TituloGeradoDto>> {
    const { limite } = entrada;
    const aposData = entrada.cursor === undefined ? null : cursorDosGerados.decodificar(entrada.cursor).data;
    const chave = { organizacaoId: ator.organizacaoId, id };
    const lidos = await this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const recorrencia = await this.deps.recorrencias.obter(tx, chave);
      if (recorrencia === null) throw new ErroNaoEncontrado('Recorrência');
      return this.deps.geracoes.pagina(tx, { chave, aposData, quantos: limite + 1 });
    });
    const itens = lidos.slice(0, limite).map((gerado) => this.deps.mapper.tituloGeradoParaDto(gerado));
    const ultimo = itens.at(-1);
    const temMais = lidos.length > limite && ultimo !== undefined;
    return { itens, proximoCursor: temMais ? cursorDosGerados.codificar({ data: ultimo.vencimento }) : null };
  }
}
