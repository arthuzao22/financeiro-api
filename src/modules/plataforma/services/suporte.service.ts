import type { Auditor } from '../../../infra/auditoria/auditor.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import { Cursor, type Pagina, type PosicaoNaLista } from '../../../shared/http/cursor.js';
import { exigirJustificativa } from '../../../shared/validators/justificativa.js';
import type { ArquivoDeSuporteDto, MembroDeSuporteDto, SuporteMapper } from '../mappers/suporte.mapper.js';
import type { ConsultaDeSuporte, SuporteRepository } from '../repositories/suporte.repository.js';
import type { EntradaConsultaDeSuporte } from '../validators/consulta-de-suporte.validator.js';
import type { PedidoDaPlataforma } from './planos.service.js';

export interface DependenciasSuporte {
  readonly banco: Banco;
  readonly suporte: SuporteRepository;
  readonly mapper: SuporteMapper;
  readonly auditor: Auditor;
}

/** Consulta de suporte a uma empresa (`:organizacaoId`). */
export interface PedidoDeSuporte extends PedidoDaPlataforma<EntradaConsultaDeSuporte> {
  readonly organizacaoId: string;
}

/** O que muda entre as consultas: a ação auditada, a leitura e o DTO. */
interface Recurso<L, D> {
  readonly acao: string;
  readonly ler: (tx: Tx, consulta: ConsultaDeSuporte) => Promise<L[]>;
  readonly paraDto: (linha: L) => D;
}

const ACAO_EQUIPE = 'plataforma.suporte.equipe';
const ACAO_ARQUIVOS = 'plataforma.suporte.arquivos';
const ENTIDADE = 'organizacao';

function paginar<L extends PosicaoNaLista, D>(
  linhas: readonly L[],
  limite: number,
  paraDto: (linha: L) => D,
): Pagina<D> {
  const pagina = linhas.slice(0, limite);
  const ultima = pagina.at(-1);
  const temMais = linhas.length > limite && ultima !== undefined;
  return {
    itens: pagina.map(paraDto),
    proximoCursor: temMais ? Cursor.codificar({ criadoEm: ultima.criadoEm, id: ultima.id }) : null,
  };
}

/**
 * Suporte da plataforma (S2.9, D42): o admin lê dados de uma empresa com motivo (RN-17). Cada
 * consulta é uma transação `comSuporte`: primeiro a auditoria `acesso_excepcional` (com o motivo e
 * os filtros), depois `READ ONLY` e a leitura. Empresa inexistente: 404 e nada gravado.
 */
export class SuporteService {
  constructor(private readonly deps: DependenciasSuporte) {}

  async equipe(pedido: PedidoDeSuporte): Promise<Pagina<MembroDeSuporteDto>> {
    return this.consultar(pedido, {
      acao: ACAO_EQUIPE,
      ler: async (tx, consulta) => this.deps.suporte.equipe(tx, consulta),
      paraDto: (membro) => this.deps.mapper.paraMembro(membro),
    });
  }

  async arquivos(pedido: PedidoDeSuporte): Promise<Pagina<ArquivoDeSuporteDto>> {
    return this.consultar(pedido, {
      acao: ACAO_ARQUIVOS,
      ler: async (tx, consulta) => this.deps.suporte.arquivos(tx, consulta),
      paraDto: (arquivo) => this.deps.mapper.paraArquivo(arquivo),
    });
  }

  private async consultar<L extends PosicaoNaLista, D>(
    pedido: PedidoDeSuporte,
    recurso: Recurso<L, D>,
  ): Promise<Pagina<D>> {
    const motivo = exigirJustificativa(pedido.entrada.motivo);
    const { cursor, limite } = pedido.entrada;
    const apos = cursor === undefined ? null : Cursor.decodificar(cursor);
    const consulta = { organizacaoId: pedido.organizacaoId, quantos: limite + 1, apos };
    const linhas = await this.deps.banco.comSuporte(
      pedido.admin,
      async (tx) => this.auditar(tx, pedido, { acao: recurso.acao, motivo }),
      async (tx) => recurso.ler(tx, consulta),
    );
    return paginar(linhas, limite, recurso.paraDto);
  }

  private async auditar(
    tx: Tx,
    pedido: PedidoDeSuporte,
    acesso: { readonly acao: string; readonly motivo: string },
  ): Promise<void> {
    const existe = await this.deps.suporte.existe(tx, pedido.organizacaoId);
    if (!existe) throw new ErroNaoEncontrado('Organização');
    const { cursor, limite } = pedido.entrada;
    await this.deps.auditor.registrar(tx, {
      organizacaoId: pedido.organizacaoId,
      usuarioId: pedido.admin.usuarioId,
      acao: acesso.acao,
      entidadeTipo: ENTIDADE,
      entidadeId: pedido.organizacaoId,
      acessoExcepcional: true,
      depois: { motivo: acesso.motivo, filtros: { limite, cursor: cursor ?? null } },
      origem: pedido.origem,
    });
  }
}
