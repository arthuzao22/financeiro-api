import { z } from 'zod';
import type { ParcelaPrevista } from '../../../domain/titulos/parcelamento.js';
import type { RegraDeEncargos } from '../../../domain/titulos/regra-de-encargos.js';
import { STATUS_DA_PARCELA, type StatusDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import { STATUS_DO_TITULO, type StatusDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import type { TipoDoTitulo } from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { idsEmOrdem } from '../../../infra/ids/ids-em-ordem.js';
import type { ChaveDoTitulo } from './titulos.repository.js';

/** Parcelas que entram, na criação ou na edição: nascem abertas, com a mesma conta e os mesmos encargos. */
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
  /** Na edição, o próprio título não conta (D54 j); `null` na criação. */
  readonly excetoTituloId: string | null;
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

/** Parcela não cancelada travada para a edição (D51 5). */
export interface ParcelaTravada {
  readonly id: string;
  readonly versao: number;
  /** Tem principal baixado (`valor_baixado > 0`). */
  readonly comBaixa: boolean;
}

/** Uma parcela mantida pela edição, com o número final e a versão lida na trava. */
export interface ParcelaAlterada {
  readonly id: string;
  readonly numero: number;
  readonly valor: Dinheiro;
  readonly vencimento: DataDeNegocio;
  readonly contaPrevistaId: string | null;
  readonly versao: number;
}

export interface LoteDeAlteracoes {
  readonly titulo: ChaveDoTitulo;
  readonly parcelas: readonly ParcelaAlterada[];
  /** Os encargos do título, iguais em todas (D54 f). */
  readonly encargos: RegraDeEncargos;
}

/** A parcela travada para o agendamento (D55 g). */
export interface ParcelaAgendavel {
  readonly id: string;
  readonly tituloId: string;
  readonly status: StatusDaParcela;
  readonly dataProgramada: DataDeNegocio | null;
  readonly contaPrevistaId: string | null;
  readonly versao: number;
}

/** O agendamento a gravar, só se a parcela ainda estiver na versão lida. */
export interface AgendamentoGravado {
  readonly chave: ChaveDaParcela;
  readonly versaoLida: number;
  readonly dataProgramada: DataDeNegocio | null;
  readonly contaPrevistaId: string | null;
}

export interface ChaveDaParcela {
  readonly organizacaoId: string;
  readonly id: string;
}

const LinhaAgendavel = z.object({
  id: z.uuid(),
  titulo_id: z.uuid(),
  status: z.enum(STATUS_DA_PARCELA),
  data_programada: z.string().nullable(),
  conta_prevista_id: z.uuid().nullable(),
  versao: z.number().int(),
});

function agendavelDe(linha: z.infer<typeof LinhaAgendavel>): ParcelaAgendavel {
  return {
    id: linha.id,
    tituloId: linha.titulo_id,
    status: linha.status,
    dataProgramada: linha.data_programada === null ? null : DataDeNegocio.deTexto(linha.data_programada),
    contaPrevistaId: linha.conta_prevista_id,
    versao: linha.versao,
  };
}

const LinhasTravadas = z.array(z.object({ id: z.uuid(), versao: z.number().int(), com_baixa: z.boolean() }));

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
  /** As não canceladas do título, `FOR UPDATE` por id (depois do título: D51 5). */
  async travarDoTitulo(tx: Tx, titulo: ChaveDoTitulo): Promise<ParcelaTravada[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, versao, valor_baixado > 0 AS com_baixa FROM parcelas
       WHERE organizacao_id = ${titulo.organizacaoId}::uuid AND titulo_id = ${titulo.id}::uuid
         AND status <> 'cancelada'
       ORDER BY id
         FOR UPDATE`;
    return LinhasTravadas.parse(linhas).map((linha) => ({
      id: linha.id,
      versao: linha.versao,
      comBaixa: linha.com_baixa,
    }));
  }

  /** Uma parcela, `FOR UPDATE` (depois do título: D55 g); `null` se não é desta empresa. */
  async travarUma(tx: Tx, chave: ChaveDaParcela): Promise<ParcelaAgendavel | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, titulo_id, status, data_programada::text AS data_programada, conta_prevista_id, versao
        FROM parcelas
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid
         FOR UPDATE`;
    return z.array(LinhaAgendavel).parse(linhas).map(agendavelDe)[0] ?? null;
  }

  /** Data programada e conta prevista, subindo a versão; `false` se a versão mudou (D55 g). */
  async agendar(tx: Tx, agendamento: AgendamentoGravado): Promise<boolean> {
    const { chave } = agendamento;
    const alteradas = await tx.$executeRaw`
      UPDATE parcelas
         SET data_programada = ${agendamento.dataProgramada?.paraTexto() ?? null}::date,
             conta_prevista_id = ${agendamento.contaPrevistaId}::uuid,
             versao = versao + 1, updated_at = now()
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid
         AND versao = ${agendamento.versaoLida}`;
    return alteradas === 1;
  }

  /**
   * Um UPDATE para todas (unnest): número, valor, vencimento, conta e encargos, subindo a versão,
   * só em parcela aberta na versão lida. Devolve quantas mudaram (diferente do pedido = corrida).
   */
  async atualizarLote(tx: Tx, lote: LoteDeAlteracoes): Promise<number> {
    const { parcelas, encargos, titulo } = lote;
    const ids = parcelas.map((parcela) => parcela.id);
    const numeros = parcelas.map((parcela) => parcela.numero);
    const valores = parcelas.map((parcela) => parcela.valor.paraDecimal());
    const vencimentos = parcelas.map((parcela) => parcela.vencimento.paraTexto());
    const contas = parcelas.map((parcela) => parcela.contaPrevistaId);
    const versoes = parcelas.map((parcela) => parcela.versao);
    return tx.$executeRaw`
      UPDATE parcelas p
         SET numero = u.numero, valor = u.valor, vencimento = u.vencimento, conta_prevista_id = u.conta,
             multa_pct = ${encargos.multa.paraDecimal()}::numeric,
             juros_mes_pct = ${encargos.jurosAoMes.paraDecimal()}::numeric,
             desconto_valor = ${encargos.desconto.paraDecimal()}::numeric,
             desconto_ate = ${encargos.descontoAte?.paraTexto() ?? null}::date,
             versao = p.versao + 1, updated_at = now()
        FROM unnest(${ids}::uuid[], ${numeros}::int[], ${valores}::numeric[], ${vencimentos}::date[],
                    ${contas}::uuid[], ${versoes}::int[]) AS u(id, numero, valor, vencimento, conta, versao)
       WHERE p.organizacao_id = ${titulo.organizacaoId}::uuid AND p.titulo_id = ${titulo.id}::uuid
         AND p.id = u.id AND p.status = 'aberta' AND p.versao = u.versao`;
  }

  /**
   * Confere agora (não no COMMIT) o número único entre as não canceladas
   * (`parcelas_numero_ativo_ex`, adiável): a violação sai como 23P01 aqui.
   */
  async conferirNumeroUnico(tx: Tx): Promise<void> {
    await tx.$executeRaw`SET CONSTRAINTS parcelas_numero_ativo_ex IMMEDIATE`;
  }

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
   * RN-07b (D52 g, D54 j), na criação e na edição: parcelas não canceladas de títulos não
   * cancelados do mesmo tipo e da mesma pessoa com algum dos pares (valor, vencimento), fora o
   * título em edição. Liquidada e rejeitado contam. Ordem: vencimento, criação do
   * título, número.
   *
   * As parcelas saem numa busca só, pela empresa e pelos vencimentos (`parcelas_agenda_ix`), e o título pela chave:
   * com a estatística de antes de a empresa entrar, o banco leria as parcelas dela uma vez por par. Com o RLS, o
   * valor não entra como condição do índice.
   */
  async possiveisDuplicidades(tx: Tx, consulta: ConsultaDeDuplicidade): Promise<ParcelaExistente[]> {
    const valores = consulta.pares.map((par) => par.valor.paraDecimal());
    const vencimentos = consulta.pares.map((par) => par.vencimento.paraTexto());
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT p.id, p.numero, p.valor::text AS valor, p.vencimento::text AS vencimento, t.id AS titulo_id,
             t.status, t.descricao, t.documento_numero, t.created_at
        FROM (SELECT * FROM parcelas
               WHERE organizacao_id = ${consulta.organizacaoId}::uuid AND status <> 'cancelada'
                 AND vencimento = ANY(${[...new Set(vencimentos)]}::date[])
                 AND ((valor, vencimento) IN (
                   SELECT * FROM unnest(${valores}::numeric[], ${vencimentos}::date[]))) IS TRUE OFFSET 0) p
        JOIN titulos t ON t.id = p.titulo_id AND (t.organizacao_id = p.organizacao_id) IS TRUE
       WHERE t.pessoa_id = ${consulta.pessoaId}::uuid AND t.tipo = ${consulta.tipo}
         AND t.status <> 'cancelado'
         AND (${consulta.excetoTituloId}::uuid IS NULL OR t.id <> ${consulta.excetoTituloId}::uuid)
       ORDER BY p.vencimento, t.created_at, p.numero, p.id
       LIMIT ${consulta.limite}`;
    return z.array(LinhaExistente).parse(linhas).map(existenteDe);
  }
}
