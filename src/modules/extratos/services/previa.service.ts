import { z } from 'zod';
import type { Ator } from '../../../domain/permissoes/ator.js';
import { type ConferenciaDoSaldo, conferirSaldoInformado } from '../../../domain/extratos/saldo-informado.js';
import type { Banco, Tx } from '../../../infra/db/banco.js';
import { ErroNaoEncontrado } from '../../../shared/errors/index.js';
import { CursorTipado } from '../../../shared/http/cursor-tipado.js';
import type {
  ContaDoExtrato,
  ContasParaExtratoService,
} from '../../contas-financeiras/services/contas-para-extrato.service.js';
import type { LivroAConciliarService } from '../../movimentacoes/services/livro-a-conciliar.service.js';
import type { ImportacaoMapper, PreviaDto } from '../mappers/importacao.mapper.js';
import type { ExtratoLinhasRepository } from '../repositories/extrato-linhas.repository.js';
import type { ImportacaoLinhasRepository } from '../repositories/importacao-linhas.repository.js';
import type {
  ChaveDaImportacao,
  DadosDaImportacao,
  ImportacoesRepository,
} from '../repositories/importacoes.repository.js';
import type { LinhaDaPrevia } from '../repositories/linha-da-previa.js';
import type { EntradaVerPrevia } from '../validators/ver-previa.validator.js';

export interface DependenciasDaPrevia {
  readonly banco: Banco;
  readonly importacoes: ImportacoesRepository;
  readonly linhas: ImportacaoLinhasRepository;
  readonly extrato: ExtratoLinhasRepository;
  readonly contas: ContasParaExtratoService;
  readonly livro: Pick<LivroAConciliarService, 'soltasDaImportacao'>;
  readonly mapper: ImportacaoMapper;
}

export interface PedidoDaPrevia {
  readonly ator: Ator;
  readonly id: string;
  readonly entrada: EntradaVerPrevia;
}

export interface PaginaDaPrevia {
  readonly dados: PreviaDto;
  readonly proximoCursor: string | null;
}

interface Lida {
  readonly importacao: DadosDaImportacao;
  readonly conta: ContaDoExtrato;
  readonly conferencia: ConferenciaDoSaldo | null;
  readonly temLancamentoSolto: boolean;
  readonly linhas: readonly LinhaDaPrevia[];
}

const COMECO = 0;
/** O maior `integer` do Postgres, que é o tipo de `posicao`. */
const MAIOR_POSICAO = 2_147_483_647;
/** Na ordem do arquivo. */
const cursor = new CursorTipado<{ readonly posicao: number }>(
  z.object({ posicao: z.number().int().min(1).max(MAIOR_POSICAO) }).strict(),
);

/** A pré-visualização de uma importação da empresa ativa (S7.3b). Sem auditoria. */
export class PreviaService {
  constructor(private readonly deps: DependenciasDaPrevia) {}

  /** 404 se não existe ou é de outra empresa. Tudo do mesmo instante: o job não aparece pela metade. */
  async ver({ ator, id, entrada }: PedidoDaPrevia): Promise<PaginaDaPrevia> {
    const noBanco = ator.noBanco();
    const chave = { id, organizacaoId: noBanco.organizacaoId };
    const { linhas, ...lida } = await this.deps.banco.comTenant(
      noBanco,
      async (tx) => this.ler(tx, chave, entrada),
      { retratoUnico: true },
    );
    const pagina = linhas.slice(0, entrada.limite);
    const ultima = pagina.at(-1);
    const temMais = linhas.length > entrada.limite && ultima !== undefined;
    return {
      dados: {
        ...this.deps.mapper.paraDto(lida, ator),
        linhas: pagina.map((linha) => this.deps.mapper.linhaParaDto(linha)),
      },
      proximoCursor: temMais ? cursor.codificar({ posicao: ultima.posicao }) : null,
    };
  }

  private async ler(tx: Tx, chave: ChaveDaImportacao, entrada: EntradaVerPrevia): Promise<Lida> {
    const importacao = await this.deps.importacoes.obter(tx, chave);
    if (importacao === null) throw new ErroNaoEncontrado('Importação');
    const linhas = await this.deps.linhas.listar(tx, {
      importacao: chave,
      situacao: entrada.situacao,
      apos: entrada.cursor === undefined ? COMECO : cursor.decodificar(entrada.cursor).posicao,
      quantos: entrada.limite + 1,
    });
    const { organizacaoId } = chave;
    const conta = await this.deps.contas.obter(tx, { id: importacao.contaId, organizacaoId });
    const conferencia = await this.conferir(tx, chave, { importacao, conta });
    const temLancamentoSolto = await this.temLancamentoSolto(tx, chave, importacao);
    return { importacao, conta, conferencia, temLancamentoSolto, linhas };
  }

  /** Só na confirmada, a única que se desfaz, e se nada antes já tira `desfazer`: a consulta percorre a conta. */
  private async temLancamentoSolto(
    tx: Tx,
    { id: importacaoId, organizacaoId }: ChaveDaImportacao,
    { status, contaId, temLinhaConciliada, temOutraAberta }: DadosDaImportacao,
  ): Promise<boolean> {
    if (status !== 'confirmada' || temLinhaConciliada || temOutraAberta) return false;
    const { livro } = this.deps;
    const { quantidade } = await livro.soltasDaImportacao(tx, { organizacaoId, contaId, importacaoId });
    return quantidade > 0;
  }

  /**
   * O saldo que o banco escreveu contra o que a conta teria com as novas. Só na `pronta`: antes não há linhas,
   * e depois de confirmada as de outras importações entrariam na soma.
   */
  private async conferir(
    tx: Tx,
    chave: ChaveDaImportacao,
    { importacao, conta }: Pick<Lida, 'importacao' | 'conta'>,
  ): Promise<ConferenciaDoSaldo | null> {
    const { status, contaId, saldoInformado } = importacao;
    if (status !== 'pronta' || saldoInformado === null) return null;
    const { organizacaoId } = chave;
    const { abertura } = conta;
    const { data } = saldoInformado;
    const periodo = { de: abertura.corte, ate: data };
    const doExtrato = await this.deps.extrato.somar(tx, { organizacaoId, contaId }, periodo);
    const novas = await this.deps.linhas.somarNovas(tx, chave, periodo);
    const somas = [doExtrato, novas].map((valor) => ({ data, valor }));
    return conferirSaldoInformado(saldoInformado, abertura, somas);
  }
}
