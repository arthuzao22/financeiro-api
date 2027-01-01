import type { Ator } from '../../../domain/permissoes/ator.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import type { Pagina } from '../../../shared/http/cursor.js';
import type { ContasParaConciliarService } from '../../contas-financeiras/services/contas-para-conciliar.service.js';
import type {
  ConsultaDoExtrato,
  LinhaNaLista,
  LinhasDoExtratoService,
} from '../../extratos/services/linhas-do-extrato.service.js';
import type {
  LinhaDoExtratoDto,
  LinhaDoExtratoMapper,
  TamanhoPorConciliacao,
} from '../mappers/linha-do-extrato.mapper.js';
import type { AjusteDasConsultasRepository } from '../../../infra/db/ajuste-das-consultas.repository.js';
import type { ConciliacoesRepository } from '../repositories/conciliacoes.repository.js';
import type { EntradaListarExtratos } from '../validators/listar-extratos.validator.js';
import { cursorDoExtrato } from './cursor-do-extrato.js';

export interface DependenciasDaConsultaDeExtratos {
  readonly banco: Pick<Banco, 'comTenant'>;
  readonly ajuste: Pick<AjusteDasConsultasRepository, 'preparar'>;
  readonly contas: Pick<ContasParaConciliarService, 'exigirDaEmpresa'>;
  readonly extrato: Pick<LinhasDoExtratoService, 'listar'>;
  readonly conciliacoes: Pick<ConciliacoesRepository, 'tamanhosDas'>;
  readonly mapper: LinhaDoExtratoMapper;
}

interface PaginaLida {
  readonly linhas: readonly LinhaNaLista[];
  readonly temMais: boolean;
  readonly tamanhos: TamanhoPorConciliacao;
}

/** Leva menos de 1 s com 200 mil linhas na conta. */
const PRAZO_MS = 5_000;

/** Linhas, conciliações e contagens são consultas separadas: um desfazer entre elas daria situação que não houve. */
const NUM_RETRATO_SO = { retratoUnico: true, timeoutMs: PRAZO_MS } as const;

function consultaDe(ator: Ator, entrada: EntradaListarExtratos): ConsultaDoExtrato {
  const { contaId, cursor: recebido, limite, ...filtros } = entrada;
  return {
    conta: { organizacaoId: ator.organizacaoId, contaId },
    filtros,
    apos: recebido === undefined ? null : cursorDoExtrato.decodificar(recebido),
    quantos: limite + 1,
  };
}

/** As linhas do extrato importado de uma conta, ativa ou não (`GET /extratos`). Só leitura, sem auditoria. */
export class ConsultaDeExtratosService {
  constructor(private readonly deps: DependenciasDaConsultaDeExtratos) {}

  async listar(ator: Ator, entrada: EntradaListarExtratos): Promise<Pagina<LinhaDoExtratoDto>> {
    const consulta = consultaDe(ator, entrada);
    const { linhas, temMais, tamanhos } = await this.deps.banco.comTenant(
      ator.noBanco(),
      async (tx) => this.ler(tx, consulta, entrada.limite),
      NUM_RETRATO_SO,
    );
    const ultima = linhas.at(-1);
    return {
      itens: linhas.map((linha) => this.deps.mapper.paraDto(linha, tamanhos, ator)),
      proximoCursor:
        temMais && ultima !== undefined
          ? cursorDoExtrato.codificar({ data: ultima.data.paraTexto(), id: ultima.id })
          : null,
    };
  }

  private async ler(tx: Tx, consulta: ConsultaDoExtrato, limite: number): Promise<PaginaLida> {
    const { ajuste, contas, extrato } = this.deps;
    const { organizacaoId, contaId } = consulta.conta;
    await ajuste.preparar(tx, PRAZO_MS);
    await contas.exigirDaEmpresa(tx, { organizacaoId, id: contaId });
    const lidas = await extrato.listar(tx, consulta);
    const linhas = lidas.slice(0, limite);
    const tamanhos = await this.tamanhosNa(tx, organizacaoId, linhas);
    return { linhas, temMais: lidas.length > limite, tamanhos };
  }

  private async tamanhosNa(
    tx: Tx,
    organizacaoId: string,
    linhas: readonly LinhaNaLista[],
  ): Promise<TamanhoPorConciliacao> {
    const ids = [...new Set(linhas.flatMap(({ conciliacaoId }) => conciliacaoId ?? []))];
    if (ids.length === 0) return new Map();
    const tamanhos = await this.deps.conciliacoes.tamanhosDas(tx, { organizacaoId, ids });
    return new Map(tamanhos.map((tamanho) => [tamanho.id, tamanho]));
  }
}
