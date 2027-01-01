import { z } from 'zod';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { SituacaoNaConciliacao } from '../../../domain/conciliacao/situacao-da-movimentacao.js';
import type { AjusteDasConsultasRepository } from '../../../infra/db/ajuste-das-consultas.repository.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import { DataSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type {
  ConciliacaoDaPagina,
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
import type { SituacaoNaConciliacaoService } from './situacao-na-conciliacao.service.js';

export interface DependenciasDaConsulta {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly ajuste: Pick<AjusteDasConsultasRepository, 'preparar'>;
  readonly listagem: Pick<ListagemDeMovimentacoesRepository, 'listar'>;
  readonly conciliadas: Pick<MovimentacoesConciliadasService, 'entre' | 'daConciliacao'>;
  readonly situacoes: Pick<SituacaoNaConciliacaoService, 'idsDaPagina' | 'das'>;
  readonly mapper: MovimentacaoMapper;
}

interface LinhasLidas extends ConciliacaoDaPagina {
  readonly pagina: readonly MovimentacaoNaLista[];
  readonly temMais: boolean;
}

/** Com o filtro da situação e 200 mil movimentações: cerca de 1 s, e até 3 s com a máquina ocupada. */
const PRAZO_MS = 5_000;

/**
 * A página, as conciliações e as situações são consultas separadas, e a já estornada também se concilia: entre
 * elas, uma linha estornada e depois conciliada sairia como válida e conciliada, situação que nunca existiu.
 */
const NUM_RETRATO_SO = { retratoUnico: true, timeoutMs: PRAZO_MS } as const;

/** O livro anda por (data efetiva, id), do mais novo para o mais antigo. */
const cursor = new CursorTipado<PosicaoNoLivro>(z.object({ data: DataSchema, id: UuidSchema }).strict());

interface PedidoDaPagina {
  readonly consulta: ConsultaDoLivro;
  readonly conciliacaoId: string | undefined;
  readonly situacao: SituacaoNaConciliacao | undefined;
  readonly limite: number;
}

function pedidoDe(ator: Ator, entrada: EntradaListarMovimentacoes): PedidoDaPagina {
  const { cursor: recebido, limite, conciliacaoId, situacaoConciliacao: situacao, ...filtros } = entrada;
  const consulta = {
    organizacaoId: ator.organizacaoId,
    filtros,
    apos: recebido === undefined ? null : cursor.decodificar(recebido),
    quantos: limite + 1,
  };
  return { consulta, conciliacaoId, situacao, limite };
}

/** Ela, a outra perna (tira o estornar) e a outra do par original e estorno (decide a situação). */
const aConferir = ({ id, outraPernaId, estornoId, estornoDeId }: MovimentacaoNaLista): string[] =>
  [id, outraPernaId, estornoId, estornoDeId].filter((outro) => outro !== null);

const semNenhuma = ({ ids }: ConsultaDoLivro): boolean => ids?.length === 0;

/**
 * O livro da empresa ativa (`GET /movimentacoes`, D85). A linha gravada não muda nem some (RN-04): entre
 * duas páginas nada se repete nem é pulado, e o lançamento em data já lida só aparece ao recarregar. Sem
 * auditoria.
 */
export class ConsultaDeMovimentacoesService {
  constructor(private readonly deps: DependenciasDaConsulta) {}

  async listar(ator: Ator, entrada: EntradaListarMovimentacoes): Promise<Pagina<MovimentacaoDto>> {
    const pedido = pedidoDe(ator, entrada);
    const { pagina, temMais, ...conciliacao } = await this.deps.banco.comTenant(
      ator.noBanco(),
      async (tx) => this.ler(tx, pedido),
      NUM_RETRATO_SO,
    );
    const ultima = pagina.at(-1);
    return {
      itens: pagina.map((linha) => this.deps.mapper.paraDto(linha, conciliacao, ator)),
      proximoCursor:
        temMais && ultima !== undefined
          ? cursor.codificar({ data: ultima.dataEfetiva.paraTexto(), id: ultima.id })
          : null,
    };
  }

  private async ler(tx: Tx, pedido: PedidoDaPagina): Promise<LinhasLidas> {
    const { consulta, limite } = pedido;
    const { organizacaoId } = consulta;
    await this.deps.ajuste.preparar(tx, PRAZO_MS);
    const linhas = await this.linhasDo(tx, pedido);
    const pagina = linhas.slice(0, limite);
    const conciliacoes = await this.conciliacoesDas(tx, organizacaoId, pagina);
    const situacoes = await this.deps.situacoes.das(tx, {
      organizacaoId,
      linhas: pagina,
      conciliadas: [...conciliacoes.keys()],
    });
    return { pagina, temMais: linhas.length > limite, conciliacoes, situacoes };
  }

  /** Os ids da conciliação e os da situação vêm antes, à parte: um JOIN com os itens depende da estatística. */
  private async linhasDo(tx: Tx, pedido: PedidoDaPagina): Promise<readonly MovimentacaoNaLista[]> {
    const daConciliacao = await this.naConciliacao(tx, pedido);
    const consulta = await this.naSituacao(tx, daConciliacao, pedido.situacao);
    return semNenhuma(consulta) ? [] : this.deps.listagem.listar(tx, consulta);
  }

  private async naConciliacao(tx: Tx, { consulta, conciliacaoId }: PedidoDaPagina): Promise<ConsultaDoLivro> {
    if (conciliacaoId === undefined) return consulta;
    const { organizacaoId } = consulta;
    const ids = await this.deps.conciliadas.daConciliacao(tx, { organizacaoId, conciliacaoId });
    return { ...consulta, ids };
  }

  private async naSituacao(
    tx: Tx,
    consulta: ConsultaDoLivro,
    situacao: SituacaoNaConciliacao | undefined,
  ): Promise<ConsultaDoLivro> {
    if (situacao === undefined || semNenhuma(consulta)) return consulta;
    return { ...consulta, ids: await this.deps.situacoes.idsDaPagina(tx, consulta, situacao) };
  }

  /** Numa consulta só, pelos ids: um `EXISTS` por linha, com a estatística velha, relê a empresa a cada uma. */
  private async conciliacoesDas(
    tx: Tx,
    organizacaoId: string,
    pagina: readonly MovimentacaoNaLista[],
  ): Promise<ConciliacaoPorMovimentacao> {
    const ids = pagina.flatMap(aConferir);
    const conciliadas = await this.deps.conciliadas.entre(tx, { organizacaoId, ids: [...new Set(ids)] });
    return new Map(conciliadas.map(({ movimentacaoId, conciliacaoId }) => [movimentacaoId, conciliacaoId]));
  }
}
