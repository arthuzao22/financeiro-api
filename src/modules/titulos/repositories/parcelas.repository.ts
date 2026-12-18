import { z } from 'zod';
import type { ParcelaPrevista } from '../../../domain/titulos/parcelamento.js';
import type { RegraDeEncargos } from '../../../domain/titulos/regra-de-encargos.js';
import { STATUS_DO_TITULO, type StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { idsEmOrdem } from './ids-em-ordem.js';

/** As parcelas de um título novo: nascem abertas, com a conta prevista e os encargos do título. */
export interface LoteDeParcelas {
  readonly organizacaoId: string;
  readonly tituloId: string;
  readonly parcelas: readonly ParcelaPrevista[];
  readonly contaPrevistaId: string | null;
  readonly encargos: RegraDeEncargos;
}

/** RN-07b: mesmo tipo, mesma pessoa e um dos pares (valor, vencimento). */
export interface ConsultaDeDuplicidade {
  readonly organizacaoId: string;
  readonly tipo: TipoDoTitulo;
  readonly pessoaId: string;
  readonly pares: readonly { readonly valor: Dinheiro; readonly vencimento: DataDeNegocio }[];
  /** Quantas linhas ler (quem chama pede uma a mais para saber se há mais). */
  readonly limite: number;
}

/** Uma parcela existente que pode ser a mesma obrigação. */
export interface ParcelaExistente {
  readonly tituloId: string;
  readonly parcelaId: string;
  readonly numero: number;
  readonly valor: Dinheiro;
  readonly vencimento: DataDeNegocio;
  readonly statusDoTitulo: StatusDoTitulo;
  readonly criadoEm: Date;
  readonly descricao: string;
  readonly documentoNumero: string | null;
}

const LinhaExistente = z.object({
  id: z.uuid(),
  numero: z.number().int(),
  valor: z.string(),
  vencimento: z.string(),
  titulo_id: z.uuid(),
  status: z.enum(STATUS_DO_TITULO),
  descricao: z.string(),
  documento_numero: z.string().nullable(),
  created_at: z.date(),
});

function existenteDe(linha: z.infer<typeof LinhaExistente>): ParcelaExistente {
  return {
    tituloId: linha.titulo_id,
    parcelaId: linha.id,
    numero: linha.numero,
    valor: Dinheiro.deTexto(linha.valor),
    vencimento: DataDeNegocio.deTexto(linha.vencimento),
    statusDoTitulo: linha.status,
    criadoEm: linha.created_at,
    descricao: linha.descricao,
    documentoNumero: linha.documento_numero,
  };
}

/** Parcelas de títulos da empresa ativa (`comTenant`). Sem DELETE. */
export class ParcelasRepository {
  /** Um INSERT para todas (unnest), numeradas como vieram; ids em ordem crescente. */
  async inserirLote(tx: Tx, lote: LoteDeParcelas): Promise<void> {
    const { parcelas, encargos } = lote;
    const ids = idsEmOrdem(parcelas.length);
    const numeros = parcelas.map((parcela) => parcela.numero);
    const valores = parcelas.map((parcela) => parcela.valor.paraDecimal());
    const vencimentos = parcelas.map((parcela) => parcela.vencimento.paraTexto());
    await tx.$executeRaw`
      INSERT INTO parcelas (id, organizacao_id, titulo_id, numero, valor, vencimento, conta_prevista_id,
                            status, multa_pct, juros_mes_pct, desconto_valor, desconto_ate)
      SELECT p.id, ${lote.organizacaoId}::uuid, ${lote.tituloId}::uuid, p.numero, p.valor, p.vencimento,
             ${lote.contaPrevistaId}::uuid, 'aberta', ${encargos.multa.paraDecimal()}::numeric,
             ${encargos.jurosAoMes.paraDecimal()}::numeric, ${encargos.desconto.paraDecimal()}::numeric,
             ${encargos.descontoAte?.paraTexto() ?? null}::date
        FROM unnest(${ids}::uuid[], ${numeros}::int[], ${valores}::numeric[], ${vencimentos}::date[])
             AS p(id, numero, valor, vencimento)`;
  }

  /**
   * RN-07b (D52 g): parcelas não canceladas de títulos não cancelados do mesmo tipo e da mesma
   * pessoa com algum dos pares (valor, vencimento). Liquidada e rejeitado contam. Usa
   * `parcelas_duplicidade_ix`; ordem: vencimento, criação do título, número.
   */
  async possiveisDuplicidades(tx: Tx, consulta: ConsultaDeDuplicidade): Promise<ParcelaExistente[]> {
    const valores = consulta.pares.map((par) => par.valor.paraDecimal());
    const vencimentos = consulta.pares.map((par) => par.vencimento.paraTexto());
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT p.id, p.numero, p.valor::text AS valor, p.vencimento::text AS vencimento, t.id AS titulo_id,
             t.status, t.descricao, t.documento_numero, t.created_at
        FROM parcelas p
        JOIN titulos t ON t.organizacao_id = p.organizacao_id AND t.id = p.titulo_id
       WHERE p.organizacao_id = ${consulta.organizacaoId}::uuid AND p.status <> 'cancelada'
         AND (p.valor, p.vencimento) IN (SELECT * FROM unnest(${valores}::numeric[], ${vencimentos}::date[]))
         AND t.pessoa_id = ${consulta.pessoaId}::uuid AND t.tipo = ${consulta.tipo}
         AND t.status <> 'cancelado'
       ORDER BY p.vencimento, t.created_at, p.numero, p.id
       LIMIT ${consulta.limite}`;
    return z.array(LinhaExistente).parse(linhas).map(existenteDe);
  }
}
