import { z } from 'zod';
import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco } from '../../../infra/db/banco.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import { DataSchema, UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type { MovimentacaoDto, MovimentacaoMapper } from '../mappers/movimentacao.mapper.js';
import type {
  ConsultaDoLivro,
  ListagemDeMovimentacoesRepository,
  PosicaoNoLivro,
} from '../repositories/listagem-de-movimentacoes.repository.js';
import type { EntradaListarMovimentacoes } from '../validators/listar-movimentacoes.validator.js';

export interface DependenciasDaConsulta {
  readonly banco: Banco;
  readonly listagem: ListagemDeMovimentacoesRepository;
  readonly mapper: MovimentacaoMapper;
}

/** O livro anda por (data efetiva, id), do mais novo para o mais antigo. */
const cursor = new CursorTipado<PosicaoNoLivro>(z.object({ data: DataSchema, id: UuidSchema }).strict());

function consultaDe(ator: Ator, entrada: EntradaListarMovimentacoes): ConsultaDoLivro {
  const { cursor: recebido, limite, ...filtros } = entrada;
  return {
    organizacaoId: ator.organizacaoId,
    filtros,
    apos: recebido === undefined ? null : cursor.decodificar(recebido),
    quantos: limite + 1,
  };
}

/**
 * O livro da empresa ativa (`GET /movimentacoes`, D85). A linha gravada não muda nem some (RN-04): entre
 * duas páginas nada se repete nem é pulado, e o lançamento em data já lida só aparece ao recarregar. Sem
 * auditoria.
 */
export class ConsultaDeMovimentacoesService {
  constructor(private readonly deps: DependenciasDaConsulta) {}

  async listar(ator: Ator, entrada: EntradaListarMovimentacoes): Promise<Pagina<MovimentacaoDto>> {
    const consulta = consultaDe(ator, entrada);
    const linhas = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.listagem.listar(tx, consulta),
    );
    const pagina = linhas.slice(0, entrada.limite);
    const ultima = pagina.at(-1);
    const temMais = linhas.length > entrada.limite && ultima !== undefined;
    return {
      itens: pagina.map((linha) => this.deps.mapper.paraDto(linha, ator)),
      proximoCursor: temMais
        ? cursor.codificar({ data: ultima.dataEfetiva.paraTexto(), id: ultima.id })
        : null,
    };
  }
}
