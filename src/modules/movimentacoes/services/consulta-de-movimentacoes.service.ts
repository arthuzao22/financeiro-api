import { z } from 'zod';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import { DataSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type {
  ConciliacaoPorMovimentacao,
  MovimentacaoDto,
  MovimentacaoMapper,
} from '../mappers/movimentacao.mapper.js';
import type {
  ConsultaDoLivro,
  ListagemDeMovimentacoesRepository,
  MovimentacaoNaLista,
  PosicaoNoLivro,
} from '../repositories/listagem-de-movimentacoes.repository.js';
import type { EntradaListarMovimentacoes } from '../validators/listar-movimentacoes.validator.js';
import type { MovimentacoesConciliadasService } from './movimentacoes-conciliadas.service.js';

export interface DependenciasDaConsulta {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly listagem: Pick<ListagemDeMovimentacoesRepository, 'listar'>;
  readonly conciliadas: Pick<MovimentacoesConciliadasService, 'entre' | 'daConciliacao'>;
  readonly mapper: MovimentacaoMapper;
}

interface LinhasLidas {
  readonly pagina: readonly MovimentacaoNaLista[];
  readonly temMais: boolean;
  readonly conciliacoes: ConciliacaoPorMovimentacao;
}

/**
 * A página e as conciliações são duas consultas, e a já estornada também se concilia: entre as duas, uma linha
 * estornada e depois conciliada sairia como válida e conciliada, situação que nunca existiu.
 */
const NUM_RETRATO_SO = { retratoUnico: true } as const;

/** O livro anda por (data efetiva, id), do mais novo para o mais antigo. */
const cursor = new CursorTipado<PosicaoNoLivro>(z.object({ data: DataSchema, id: UuidSchema }).strict());

interface PedidoDaPagina {
  readonly consulta: ConsultaDoLivro;
  readonly conciliacaoId: string | undefined;
  readonly limite: number;
}

function pedidoDe(ator: Ator, entrada: EntradaListarMovimentacoes): PedidoDaPagina {
  const { cursor: recebido, limite, conciliacaoId, ...filtros } = entrada;
  const consulta = {
    organizacaoId: ator.organizacaoId,
    filtros,
    apos: recebido === undefined ? null : cursor.decodificar(recebido),
    quantos: limite + 1,
  };
  return { consulta, conciliacaoId, limite };
}

/**
 * O livro da empresa ativa (`GET /movimentacoes`, D85). A linha gravada não muda nem some (RN-04): entre
 * duas páginas nada se repete nem é pulado, e o lançamento em data já lida só aparece ao recarregar. Sem
 * auditoria.
 */
export class ConsultaDeMovimentacoesService {
  constructor(private readonly deps: DependenciasDaConsulta) {}

  async listar(ator: Ator, entrada: EntradaListarMovimentacoes): Promise<Pagina<MovimentacaoDto>> {
    const pedido = pedidoDe(ator, entrada);
    const { pagina, temMais, conciliacoes } = await this.deps.banco.comTenant(
      ator.noBanco(),
      async (tx) => this.ler(tx, pedido),
      NUM_RETRATO_SO,
    );
    const ultima = pagina.at(-1);
    return {
      itens: pagina.map((linha) => this.deps.mapper.paraDto(linha, conciliacoes, ator)),
      proximoCursor:
        temMais && ultima !== undefined
          ? cursor.codificar({ data: ultima.dataEfetiva.paraTexto(), id: ultima.id })
          : null,
    };
  }

  private async ler(tx: Tx, pedido: PedidoDaPagina): Promise<LinhasLidas> {
    const { consulta, limite } = pedido;
    const linhas = await this.linhasDo(tx, pedido);
    const pagina = linhas.slice(0, limite);
    const conciliacoes = await this.conciliacoesDas(tx, consulta.organizacaoId, pagina);
    return { pagina, temMais: linhas.length > limite, conciliacoes };
  }

  /** Os ids da conciliação vêm antes, à parte: um JOIN com os itens depende da estatística. */
  private async linhasDo(
    tx: Tx,
    { consulta, conciliacaoId }: PedidoDaPagina,
  ): Promise<readonly MovimentacaoNaLista[]> {
    const { listagem, conciliadas } = this.deps;
    if (conciliacaoId === undefined) return listagem.listar(tx, consulta);
    const { organizacaoId } = consulta;
    const ids = await conciliadas.daConciliacao(tx, { organizacaoId, conciliacaoId });
    return ids.length === 0 ? [] : listagem.listar(tx, { ...consulta, ids });
  }

  /** Numa consulta só, pelos ids: um `EXISTS` por linha, com a estatística velha, relê a empresa a cada uma. */
  private async conciliacoesDas(
    tx: Tx,
    organizacaoId: string,
    pagina: readonly MovimentacaoNaLista[],
  ): Promise<ConciliacaoPorMovimentacao> {
    const ids = pagina.flatMap(({ id, outraPernaId }) => (outraPernaId === null ? [id] : [id, outraPernaId]));
    const conciliadas = await this.deps.conciliadas.entre(tx, { organizacaoId, ids: [...new Set(ids)] });
    return new Map(conciliadas.map(({ movimentacaoId, conciliacaoId }) => [movimentacaoId, conciliacaoId]));
  }
}
