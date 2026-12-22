import { z } from 'zod';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import type { Banco } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import { UuidSchema } from '../../../shared/validators/schemas-comuns.js';
import type { VinculosDaEmpresaService } from '../../equipe/services/vinculos-da-empresa.service.js';
import type {
  HistoricoDeAprovacaoMapper,
  SolicitacaoDoHistoricoDto,
} from '../mappers/historico-de-aprovacao.mapper.js';
import type {
  SolicitacaoDeAprovacaoDto,
  SolicitacaoDeAprovacaoMapper,
  SolicitacaoVista,
} from '../mappers/solicitacao-de-aprovacao.mapper.js';
import type {
  CentralDeAprovacoesRepository,
  PendenteLida,
} from '../repositories/central-de-aprovacoes.repository.js';
import type { TituloEmAprovacaoRepository } from '../repositories/titulo-em-aprovacao.repository.js';
import type { EntradaListarAprovacoes } from '../validators/listar-aprovacoes.validator.js';
import { alcadaDe, emDecisao, leitorDe, PERMISSAO_DE_APROVAR } from './situacao-da-solicitacao.js';

export interface DependenciasDaCentral {
  readonly banco: Banco;
  readonly central: CentralDeAprovacoesRepository;
  readonly titulos: TituloEmAprovacaoRepository;
  readonly vinculos: VinculosDaEmpresaService;
  readonly mapper: SolicitacaoDeAprovacaoMapper;
  readonly historico: HistoricoDeAprovacaoMapper;
}

/** Os microssegundos do banco: `Date` corta em milissegundos e pularia ou repetiria linhas. */
const MICROSSEGUNDOS = 6;
const TAMANHO_DA_DATA = 10;
/** O ano 0000 passa no ISO e o banco o recusa (como no `DataSchema`). */
const dataExiste = (instante: string): boolean => DataDeNegocio.ehValida(instante.slice(0, TAMANHO_DA_DATA));

const cursor = new CursorTipado(
  z
    .object({
      abertaEm: z.iso.datetime({ precision: MICROSSEGUNDOS, abort: true }).refine(dataExiste),
      id: UuidSchema,
    })
    .strict(),
);

function vistaDe({ solicitacao, decisoes, titulo, resumo }: PendenteLida): SolicitacaoVista {
  return {
    solicitacao,
    alcada: alcadaDe(solicitacao),
    emDecisao: emDecisao({ solicitacao, titulo, decisoes }),
    titulo: resumo,
  };
}

/**
 * Leituras de aprovação da empresa ativa (S5.5c; RN-08, D61, D64, D65 d). Papel e permissões são os do
 * `Ator` da requisição; quem confere de novo é a decisão. Leituras não são auditadas.
 */
export class CentralDeAprovacoesService {
  constructor(private readonly deps: DependenciasDaCentral) {}

  /** Só o que o ator pode decidir agora, da mais antiga para a mais nova. */
  async listarPendentes(
    ator: Ator,
    entrada: EntradaListarAprovacoes,
  ): Promise<Pagina<SolicitacaoDeAprovacaoDto>> {
    const leitor = leitorDe(ator);
    const { organizacaoId } = ator;
    const { limite, cursor: recebido, ...filtros } = entrada;
    const apos = recebido === undefined ? null : cursor.decodificar(recebido);
    const consulta = { organizacaoId, leitor, filtros, quantos: limite + 1, apos };
    const lidas = await this.deps.banco.comTenant(ator.noBanco(), async (tx) =>
      this.deps.central.pendentes(tx, consulta),
    );
    const pagina = lidas.slice(0, limite);
    const ultima = pagina.at(-1);
    const temMais = lidas.length > limite && ultima !== undefined;
    return {
      itens: pagina.map((lida) => this.deps.mapper.paraDto(vistaDe(lida), leitor)),
      proximoCursor: temMais ? cursor.codificar(ultima.posicao) : null,
    };
  }

  /** Todas as solicitações do título, com o módulo ligado ou não (D65 d); vazia se nunca houve. */
  async historicoDo(ator: Ator, tituloId: string): Promise<SolicitacaoDoHistoricoDto[]> {
    const leitor = leitorDe(ator);
    const chave = { organizacaoId: ator.organizacaoId, tituloId };
    return this.deps.banco.comTenant(ator.noBanco(), async (tx) => {
      const titulo = await this.deps.titulos.buscar(tx, chave);
      if (titulo === null) throw new ErroNaoEncontrado('Título');
      const lidas = await this.deps.central.historico(tx, chave);
      const pessoas = await this.deps.vinculos.comPermissao(tx, ator, PERMISSAO_DE_APROVAR);
      const nomes = new Map(pessoas.map(({ usuarioId, nome }) => [usuarioId, nome] as const));
      return lidas.map((lida) => {
        const pendente = lida.solicitacao.status === 'pendente';
        const situacao = pendente ? emDecisao({ ...lida, titulo }) : null;
        return this.deps.historico.paraDto({ ...lida, emDecisao: situacao }, { leitor, nomes });
      });
    });
  }
}
