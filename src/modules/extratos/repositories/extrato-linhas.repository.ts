import { z } from 'zod';
import type { Lancamento } from '../../../domain/extratos/leitor-de-extrato.js';
import type { LinhaGravada } from '../../../domain/extratos/linha-gravada.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { CentavosComSinalSchema } from '../../../shared/sql/centavos.js';
import { type PeriodoDaSoma, queEntram } from './importacao-linhas.repository.js';
import type { ChaveDaImportacao } from './importacoes.repository.js';

export interface ContaDoExtratoGravado {
  readonly organizacaoId: string;
  readonly contaId: string;
}

export interface LinhasALevar {
  readonly importacao: ChaveDaImportacao;
  readonly contaId: string;
  /** Posições das possíveis duplicadas aceitas. */
  readonly aceitas: readonly number[];
}

const LinhasGravadas = z.array(
  z.object({
    data: z.string(),
    valor: z.string(),
    fitid: z.string().nullable(),
    impressao_digital: z.string(),
    ocorrencia: z.number().int(),
  }),
);
const Soma = z.tuple([z.object({ centavos: CentavosComSinalSchema })]);

function gravadaDe(linha: z.infer<typeof LinhasGravadas>[number]): LinhaGravada {
  return {
    data: DataDeNegocio.deTexto(linha.data),
    valor: Dinheiro.deTextoComSinal(linha.valor),
    fitid: linha.fitid,
    impressaoDigital: linha.impressao_digital,
    ocorrencia: linha.ocorrencia,
  };
}

/** O extrato confirmado da conta (`extrato_linhas`), sem as linhas anuladas. */
export class ExtratoLinhasRepository {
  /**
   * As linhas da conta, de qualquer data, que podem mudar a classificação do arquivo: mesmo código do banco,
   * ou mesma data e valor. Dá o mesmo resultado que passar a conta inteira ao `ClassificadorDeLinhas`, porque
   * nenhuma regra dele liga linhas que não tenham uma das duas coisas em comum (a impressão digital inclui data
   * e valor). Regra nova sem isso: mude aqui também (`processar-extrato.int.test.ts` compara os dois jeitos).
   */
  async gravadasDoArquivo(
    tx: Tx,
    { organizacaoId, contaId }: ContaDoExtratoGravado,
    lancamentos: readonly Lancamento[],
  ): Promise<LinhaGravada[]> {
    const fitids = lancamentos.flatMap(({ fitid }) => fitid ?? []);
    const datas = lancamentos.map(({ data }) => data.paraTexto());
    const valores = lancamentos.map(({ valor }) => valor.paraDecimal());
    const linhas = await tx.$queryRaw<unknown[]>`
      WITH pares AS (SELECT DISTINCT p.data, p.valor
                       FROM unnest(${datas}::date[], ${valores}::numeric[]) AS p(data, valor)),
           achadas AS (
        SELECT e.id FROM extrato_linhas e
         WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.conta_id = ${contaId}::uuid
           AND e.anulada_em IS NULL AND e.fitid = ANY(${fitids}::text[])
        UNION
        SELECT e.id FROM extrato_linhas e JOIN pares p ON p.data = e.data AND p.valor = e.valor
         WHERE e.organizacao_id = ${organizacaoId}::uuid AND e.conta_id = ${contaId}::uuid
           AND e.anulada_em IS NULL)
      SELECT e.data::text AS data, e.valor::text AS valor, e.fitid, e.impressao_digital, e.ocorrencia
        FROM extrato_linhas e JOIN achadas a ON a.id = e.id
       WHERE e.organizacao_id = ${organizacaoId}::uuid
       ORDER BY e.data, e.created_at, e.posicao, e.id`;
    return LinhasGravadas.parse(linhas).map(gravadaDe);
  }

  /**
   * Da prévia ao extrato, num comando só, e devolve quantas entraram. Os gatilhos exigem a importação
   * confirmada nesta mesma transação. `force_custom_plan`: a chave estrangeira para a prévia guarda na conexão
   * o plano de tabela pequena, que relê a prévia inteira a cada linha (10.000 linhas: 4,5 s; assim, 1 s).
   */
  async levar(tx: Tx, { importacao, contaId, aceitas }: LinhasALevar): Promise<number> {
    await tx.$queryRaw`SELECT set_config('plan_cache_mode', 'force_custom_plan', true)`;
    return tx.$executeRaw`
      INSERT INTO extrato_linhas (id, organizacao_id, conta_id, importacao_id, posicao, data, valor,
                                  descricao, documento, fitid, impressao_digital, ocorrencia)
      SELECT l.id, l.organizacao_id, ${contaId}::uuid, l.importacao_id, l.posicao, l.data, l.valor,
             l.descricao, l.documento, l.fitid, l.impressao_digital, l.ocorrencia
        FROM importacao_linhas l
       WHERE l.organizacao_id = ${importacao.organizacaoId}::uuid AND l.importacao_id = ${importacao.id}::uuid
         AND ${queEntram(aceitas)}`;
  }

  /** Quanto somam as linhas do período. */
  async somar(tx: Tx, conta: ContaDoExtratoGravado, { de, ate }: PeriodoDaSoma): Promise<Dinheiro> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT (COALESCE(SUM(e.valor), 0) * 100)::numeric(38, 0)::text AS centavos FROM extrato_linhas e
       WHERE e.organizacao_id = ${conta.organizacaoId}::uuid AND e.conta_id = ${conta.contaId}::uuid
         AND e.anulada_em IS NULL AND e.data BETWEEN ${de.paraTexto()}::date AND ${ate.paraTexto()}::date`;
    return Soma.parse(linhas)[0].centavos;
  }
}
