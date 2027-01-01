import type { Ator } from '../../../domain/permissoes/ator.js';
import type { AjusteDasConsultasRepository } from '../../../infra/db/ajuste-das-consultas.repository.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type {
  ContaDaEmpresa,
  ContasParaConciliarService,
} from '../../contas-financeiras/services/contas-para-conciliar.service.js';
import type { PendentesDoExtratoService } from '../../extratos/services/pendentes-do-extrato.service.js';
import type { SituacaoNaConciliacaoService } from '../../movimentacoes/services/situacao-na-conciliacao.service.js';
import type { PendentesDto, PendentesMapper, PendentesNoLivroDto } from '../mappers/pendentes.mapper.js';

export interface DependenciasDosPendentes {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly ajuste: Pick<AjusteDasConsultasRepository, 'preparar'>;
  readonly contas: Pick<ContasParaConciliarService, 'todas'>;
  readonly extrato: Pick<PendentesDoExtratoService, 'porConta'>;
  readonly livro: Pick<SituacaoNaConciliacaoService, 'pendentesPorConta'>;
  readonly mapper: PendentesMapper;
}

/** Cada uma leva menos de 1 s com 200 mil linhas e 200 mil movimentações. */
const PRAZO_MS = 5_000;

/** Contas, períodos e contagens são consultas separadas: têm de ver o mesmo momento. */
const NUM_RETRATO_SO = { retratoUnico: true, timeoutMs: PRAZO_MS } as const;

/**
 * O que falta conciliar na empresa ativa, por conta. Em duas consultas porque o menu pede só a do extrato, a toda
 * hora, e a do livro lê todas as movimentações. Só leitura, sem auditoria.
 */
export class PendentesService {
  constructor(private readonly deps: DependenciasDosPendentes) {}

  async noExtrato(ator: Ator): Promise<PendentesDto> {
    const { extrato, mapper } = this.deps;
    return this.comContas(ator, async (tx, contas) =>
      mapper.doExtrato(contas, await extrato.porConta(tx, ator.organizacaoId)),
    );
  }

  async noLivro(ator: Ator): Promise<PendentesNoLivroDto> {
    const { livro, mapper } = this.deps;
    return this.comContas(ator, async (tx, contas) =>
      mapper.doLivro(contas, await livro.pendentesPorConta(tx, ator.organizacaoId)),
    );
  }

  private async comContas<T>(
    ator: Ator,
    ler: (tx: Tx, contas: readonly ContaDaEmpresa[]) => Promise<T>,
  ): Promise<T> {
    const { banco, ajuste, contas } = this.deps;
    return banco.comTenant(
      ator.noBanco(),
      async (tx) => {
        await ajuste.preparar(tx, PRAZO_MS);
        return ler(tx, await contas.todas(tx, ator.organizacaoId));
      },
      NUM_RETRATO_SO,
    );
  }
}
