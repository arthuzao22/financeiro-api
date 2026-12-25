import type { Tx } from '../../../infra/db/banco.js';
import type { AnexosRepository, ArquivoDaBaixa } from '../repositories/anexos.repository.js';
import type { AcaoNoAnexo, VinculoDeAnexo } from './vinculo-de-anexo.js';

export interface DependenciasDoComprovante {
  readonly vinculo: Pick<VinculoDeAnexo, 'conferir' | 'gravar'>;
  readonly anexos: Pick<AnexosRepository, 'jaLigado'>;
}

/**
 * O comprovante enviado junto com o pagamento, como o módulo `baixas` o usa (S6.4f2, D74 i, D78). Sempre na
 * transação da baixa, com o título travado. Sem teto a conferir: a baixa acabou de nascer.
 */
export class ComprovanteDaBaixaService {
  constructor(private readonly deps: DependenciasDoComprovante) {}

  /** Antes de lançar: arquivo inválido recusa a baixa inteira (D78 a). Só lê. */
  async conferir(tx: Tx, { chave, arquivoId }: Omit<ArquivoDaBaixa, 'movimentacaoId'>): Promise<void> {
    await this.deps.vinculo.conferir(tx, { chave, arquivoId, categoria: 'anexo_baixa' });
  }

  /** Depois da alocação no livro: o gatilho do banco confere na hora que a movimentação pagou o título. */
  async gravar(tx: Tx, comprovante: AcaoNoAnexo & ArquivoDaBaixa): Promise<void> {
    await this.deps.vinculo.gravar(tx, { ...comprovante, tipo: 'comprovante' });
  }

  /** O arquivo já foi ligado a esta baixa, mesmo que desvinculado depois: a repetição é a mesma baixa. */
  async jaLigado(tx: Tx, arquivo: ArquivoDaBaixa): Promise<boolean> {
    return this.deps.anexos.jaLigado(tx, arquivo);
  }
}
