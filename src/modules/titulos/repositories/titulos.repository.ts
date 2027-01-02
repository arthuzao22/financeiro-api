import { z } from 'zod';
import { STATUS_DA_PARCELA, type StatusDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import {
  STATUS_DO_TITULO,
  TIPOS_DO_TITULO,
  type StatusDoTitulo,
  type TipoDoTitulo,
} from '../../../domain/titulos/titulo.maquina.js';
import { Competencia } from '../../../domain/valores/competencia.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { Percentual } from '../../../domain/valores/percentual.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { aprovacaoDe, LinhaDaAprovacao, type DadosDaAprovacao } from './aprovacao-do-titulo.js';
import {
  baixaDoTituloDe,
  baixasDoTitulo,
  LinhaDaBaixaDoTitulo,
  type DadosDaBaixaDoTitulo,
} from './baixas-do-titulo.js';
import { DADOS_DE_PAGAMENTO_MUDARAM } from './cadastro-alterado.sql.js';
import {
  anexoDe,
  COLUNAS_DA_NOTA,
  LinhaDaNota,
  LinhaDoAnexo,
  notaDe,
  type DadosDaNotaFiscal,
  type DadosDoAnexo,
} from './documentos-do-titulo.js';
import {
  excessoDaParcelaDe,
  excessosDoTitulo,
  LinhaDoExcessoDaParcela,
  type ExcessoDaParcela,
} from './excesso-da-parcela.js';

export interface DadosDaParcela {
  readonly id: string;
  readonly numero: number;
  readonly valor: Dinheiro;
  readonly valorBaixado: Dinheiro;
  readonly vencimento: DataDeNegocio;
  readonly dataProgramada: DataDeNegocio | null;
  readonly contaPrevistaId: string | null;
  readonly status: StatusDaParcela;
  readonly multa: Percentual;
  readonly jurosAoMes: Percentual;
  readonly desconto: Dinheiro;
  readonly descontoAte: DataDeNegocio | null;
  readonly excesso: ExcessoDaParcela;
  readonly versao: number;
}

export interface DadosDaLinhaDoRateio {
  readonly categoriaId: string;
  readonly centroDeCustoId: string | null;
  readonly valor: Dinheiro;
  /** Nulo no rateio por valor. */
  readonly percentual: Percentual | null;
  /** Natureza da categoria (livre × tipo do título, só auditada: D52 c). */
  readonly natureza: string;
}

/**
 * O título com parcelas (canceladas inclusive, por número), baixas, rateio, anexos ativos (por vínculo),
 * nota fiscal e a última solicitação de aprovação, como gravado.
 */
export interface DadosDoTitulo {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly pessoa: { readonly id: string; readonly nome: string };
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly linhaDigitavel: string | null;
  readonly competencia: Competencia;
  readonly valorTotal: Dinheiro;
  readonly criadoPor: string;
  readonly aprovadoEm: Date | null;
  /** Desde a primeira aprovação (D79), em qualquer tipo e status: o aviso é `cadastroAlterado`. */
  readonly dadosDePagamentoMudaram: boolean;
  readonly canceladoMotivo: string | null;
  readonly criadoEm: Date;
  readonly versao: number;
  readonly parcelas: readonly DadosDaParcela[];
  /** Uma por alocação, estornadas inclusive, por data efetiva e id (D78 h). */
  readonly baixas: readonly DadosDaBaixaDoTitulo[];
  readonly rateio: readonly DadosDaLinhaDoRateio[];
  readonly anexos: readonly DadosDoAnexo[];
  readonly notaFiscal: DadosDaNotaFiscal | null;
  /** Em qualquer status; `null` sem solicitação ou se a última é a dispensa sem regra (D62 a). */
  readonly aprovacao: DadosDaAprovacao | null;
}

/** Colunas do título novo (nasce na versão 1, sem aprovação). */
export interface NovoTitulo {
  readonly id: string;
  readonly organizacaoId: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly pessoaId: string;
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly linhaDigitavel: string | null;
  readonly competencia: Competencia;
  readonly valorTotal: Dinheiro;
  readonly criadoPor: string;
  /** Os impedidos de aprovar que o título já traz (RN-08): só o da recorrência os tem ao nascer. */
  readonly editoresSensiveis: readonly string[];
}

export interface ChaveDoTitulo {
  readonly organizacaoId: string;
  readonly id: string;
}

/** O título travado para a edição (D51 5, D54). */
export interface TituloTravado {
  readonly id: string;
  readonly status: StatusDoTitulo;
  readonly versao: number;
}

/** Campos do título que a edição grava (D54 a; a linha já canônica). */
export interface CamposEditadosDoTitulo {
  readonly pessoaId: string;
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly linhaDigitavel: string | null;
  readonly competencia: Competencia;
}

export interface AlteracaoDoTitulo {
  readonly chave: ChaveDoTitulo;
  /** Versão lida na trava: o UPDATE só vale se a linha ainda estiver nela. */
  readonly versaoLida: number;
  readonly campos: CamposEditadosDoTitulo;
  /** Σ das parcelas não canceladas (D54 d). */
  readonly valorTotal: Dinheiro;
  /** Quem fez a edição sensível (o usuário da sessão), que também desfaz a aprovação; `null` = não sensível. */
  readonly editorSensivel: string | null;
}

/** O título não cancelado que já usa uma linha digitável (S4.9, D59 b). */
export interface ResumoDaLinha {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly valorTotal: Dinheiro;
}

const LinhaDoResumoDaLinha = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DO_TITULO),
  status: z.enum(STATUS_DO_TITULO),
  descricao: z.string(),
  documento_numero: z.string().nullable(),
  valor_total: z.string(),
});

/** O título e a versão em que foi lido. */
export interface VersaoLida {
  readonly id: string;
  readonly versao: number;
}

const LinhaTravada = z.object({ id: z.uuid(), status: z.enum(STATUS_DO_TITULO), versao: z.number().int() });

const LinhaDoTitulo = z.object({
  id: z.uuid(),
  tipo: z.enum(TIPOS_DO_TITULO),
  status: z.enum(STATUS_DO_TITULO),
  pessoa_id: z.uuid(),
  pessoa_nome: z.string(),
  descricao: z.string(),
  documento_numero: z.string().nullable(),
  linha_digitavel: z.string().nullable(),
  competencia: z.string(),
  valor_total: z.string(),
  criado_por: z.uuid(),
  aprovado_em: z.date().nullable(),
  dados_de_pagamento_mudaram: z.boolean(),
  cancelado_motivo: z.string().nullable(),
  criado_em: z.date(),
  versao: z.number().int(),
});

const LinhaDaParcela = LinhaDoExcessoDaParcela.extend({
  id: z.uuid(),
  numero: z.number().int(),
  valor: z.string(),
  valor_baixado: z.string(),
  vencimento: z.string(),
  data_programada: z.string().nullable(),
  conta_prevista_id: z.uuid().nullable(),
  status: z.enum(STATUS_DA_PARCELA),
  multa_pct: z.string(),
  juros_mes_pct: z.string(),
  desconto_valor: z.string(),
  desconto_ate: z.string().nullable(),
  versao: z.number().int(),
});

const LinhaDoRateio = z.object({
  categoria_id: z.uuid(),
  centro_custo_id: z.uuid().nullable(),
  valor: z.string(),
  percentual: z.string().nullable(),
  natureza: z.string(),
});

const dataOuNulo = (texto: string | null): DataDeNegocio | null =>
  texto === null ? null : DataDeNegocio.deTexto(texto);

function parcelaDe(linha: z.infer<typeof LinhaDaParcela>): DadosDaParcela {
  return {
    id: linha.id,
    numero: linha.numero,
    valor: Dinheiro.deTexto(linha.valor),
    valorBaixado: Dinheiro.deTexto(linha.valor_baixado),
    vencimento: DataDeNegocio.deTexto(linha.vencimento),
    dataProgramada: dataOuNulo(linha.data_programada),
    contaPrevistaId: linha.conta_prevista_id,
    status: linha.status,
    multa: Percentual.deTexto(linha.multa_pct),
    jurosAoMes: Percentual.deTexto(linha.juros_mes_pct),
    desconto: Dinheiro.deTexto(linha.desconto_valor),
    descontoAte: dataOuNulo(linha.desconto_ate),
    excesso: excessoDaParcelaDe(linha),
    versao: linha.versao,
  };
}

function linhaDoRateioDe(linha: z.infer<typeof LinhaDoRateio>): DadosDaLinhaDoRateio {
  return {
    categoriaId: linha.categoria_id,
    centroDeCustoId: linha.centro_custo_id,
    valor: Dinheiro.deTexto(linha.valor),
    percentual: linha.percentual === null ? null : Percentual.deTexto(linha.percentual),
    natureza: linha.natureza,
  };
}

type Cabecalho = Omit<
  DadosDoTitulo,
  'parcelas' | 'baixas' | 'rateio' | 'anexos' | 'notaFiscal' | 'aprovacao'
>;

function cabecalhoDe(linha: z.infer<typeof LinhaDoTitulo>): Cabecalho {
  return {
    id: linha.id,
    tipo: linha.tipo,
    status: linha.status,
    pessoa: { id: linha.pessoa_id, nome: linha.pessoa_nome },
    descricao: linha.descricao,
    documentoNumero: linha.documento_numero,
    linhaDigitavel: linha.linha_digitavel,
    competencia: Competencia.deTexto(linha.competencia),
    valorTotal: Dinheiro.deTexto(linha.valor_total),
    criadoPor: linha.criado_por,
    aprovadoEm: linha.aprovado_em,
    dadosDePagamentoMudaram: linha.dados_de_pagamento_mudaram,
    canceladoMotivo: linha.cancelado_motivo,
    criadoEm: linha.criado_em,
    versao: linha.versao,
  };
}

/**
 * D64 (n): todos os editores sensíveis desde a última aprovação ou, sem nenhuma, desde a criação. O
 * `aprovado_em` lido no SET é o de antes do UPDATE: preenchido, é a primeira edição depois dela, e a
 * lista recomeça.
 */
const editoresApos = (editor: string | null): Prisma.Sql => Prisma.sql`
  CASE WHEN ${editor}::uuid IS NULL THEN editores_sensiveis
       WHEN aprovado_em IS NOT NULL THEN ARRAY[${editor}::uuid]
       WHEN ${editor}::uuid = ANY(editores_sensiveis) THEN editores_sensiveis
       ELSE array_append(editores_sensiveis, ${editor}::uuid) END`;

/**
 * Títulos da empresa ativa, sempre em `comTenant` (RLS) e com `organizacao_id` em toda consulta.
 * Sem DELETE (RN-05). A linha digitável repetida entre os não cancelados estoura `23505`
 * `titulos_linha_digitavel_uk` (RN-07a): quem chama traduz para 409.
 */
export class TitulosRepository {
  /** Status inicial vem do service (`aguardando_aprovacao` ou `aberto`, RN-09); `criado_por` = usuário do contexto (RLS), ou o da recorrência, no worker. */
  async inserir(tx: Tx, novo: NovoTitulo): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO titulos (id, organizacao_id, tipo, pessoa_id, descricao, documento_numero,
                           linha_digitavel, competencia, valor_total, status, criado_por,
                           editores_sensiveis)
      VALUES (${novo.id}::uuid, ${novo.organizacaoId}::uuid, ${novo.tipo}, ${novo.pessoaId}::uuid,
              ${novo.descricao}, ${novo.documentoNumero}, ${novo.linhaDigitavel},
              ${novo.competencia.primeiroDia().paraTexto()}::date, ${novo.valorTotal.paraDecimal()}::numeric,
              ${novo.status}, ${novo.criadoPor}::uuid, ${[...novo.editoresSensiveis]}::uuid[])`;
  }

  /**
   * `FOR NO KEY UPDATE` (D51 5): edições, cancelamento e baixas do mesmo título entram em fila.
   * `null` se não é desta empresa.
   */
  async travar(tx: Tx, chave: ChaveDoTitulo): Promise<TituloTravado | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT id, status, versao FROM titulos
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid
         FOR NO KEY UPDATE`;
    return z.array(LinhaTravada).parse(linhas)[0] ?? null;
  }

  /**
   * O título dono da parcela, `FOR NO KEY UPDATE OF t` (D55 g): o agendamento entra na mesma fila
   * das edições, do cancelamento e das baixas do título. `null` se a parcela não é desta empresa.
   */
  async travarDaParcela(tx: Tx, parcela: ChaveDoTitulo): Promise<TituloTravado | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT t.id, t.status, t.versao
        FROM titulos t
        JOIN parcelas pa ON pa.organizacao_id = t.organizacao_id AND pa.titulo_id = t.id
       WHERE t.organizacao_id = ${parcela.organizacaoId}::uuid AND pa.id = ${parcela.id}::uuid
         FOR NO KEY UPDATE OF t`;
    return z.array(LinhaTravada).parse(linhas)[0] ?? null;
  }

  /**
   * Só sobe a `versao` (D55 g: o agendamento muda a parcela e invalida a versão do título lida por
   * uma edição). `false` se a versão mudou desde a leitura.
   */
  async subirVersao(tx: Tx, chave: ChaveDoTitulo, versaoLida: number): Promise<boolean> {
    const alteradas = await tx.$executeRaw`
      UPDATE titulos SET versao = versao + 1, updated_at = now()
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid
         AND versao = ${versaoLida}`;
    return alteradas === 1;
  }

  /**
   * O mesmo em vários, num comando só. `false` se algum mudou desde a leitura, não é da empresa ou veio
   * repetido: os outros já subiram, então quem chama tem de recusar e desfazer a transação.
   */
  async subirVersoes(tx: Tx, organizacaoId: string, lidos: readonly VersaoLida[]): Promise<boolean> {
    const ids = lidos.map(({ id }) => id);
    const versoes = lidos.map(({ versao }) => versao);
    const alteradas = await tx.$executeRaw`
      UPDATE titulos SET versao = versao + 1, updated_at = now()
        FROM unnest(${ids}::uuid[], ${versoes}::int[]) AS u(alvo_id, versao_lida)
       WHERE organizacao_id = ${organizacaoId}::uuid AND id = u.alvo_id AND versao = u.versao_lida`;
    return alteradas === lidos.length;
  }

  /**
   * Grava os campos e o total, subindo a `versao`; `false` se a versão mudou desde a leitura. A edição
   * sensível zera `aprovado_em` e acrescenta o editor no mesmo comando (RN-08, RN-10): separados, o banco
   * recusa.
   */
  async atualizar(tx: Tx, alteracao: AlteracaoDoTitulo): Promise<boolean> {
    const { chave, campos: c, editorSensivel } = alteracao;
    const alteradas = await tx.$executeRaw`
      UPDATE titulos
         SET pessoa_id = ${c.pessoaId}::uuid, descricao = ${c.descricao},
             documento_numero = ${c.documentoNumero}, linha_digitavel = ${c.linhaDigitavel},
             competencia = ${c.competencia.primeiroDia().paraTexto()}::date,
             valor_total = ${alteracao.valorTotal.paraDecimal()}::numeric,
             aprovado_em = CASE WHEN ${editorSensivel}::uuid IS NULL THEN aprovado_em END,
             editores_sensiveis = ${editoresApos(editorSensivel)},
             versao = versao + 1, updated_at = now()
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND id = ${chave.id}::uuid
         AND versao = ${alteracao.versaoLida}`;
    return alteradas === 1;
  }

  /** RN-07a: a linha (canônica) já está num título não cancelado da empresa. */
  async linhaEmUso(tx: Tx, organizacaoId: string, digitos: string): Promise<boolean> {
    return (await this.comALinha(tx, organizacaoId, digitos)) !== null;
  }

  /** O título não cancelado da empresa com a linha (S4.9, RN-07a), ou `null`; base de `linhaEmUso`. */
  async comALinha(tx: Tx, organizacaoId: string, digitos: string): Promise<ResumoDaLinha | null> {
    const [linha] = z.array(LinhaDoResumoDaLinha).parse(
      await tx.$queryRaw<unknown[]>`
        SELECT id, tipo, status, descricao, documento_numero, valor_total::text AS valor_total
          FROM titulos
         WHERE organizacao_id = ${organizacaoId}::uuid AND linha_digitavel = ${digitos}
           AND status <> 'cancelado'
         LIMIT 1`,
    );
    if (linha === undefined) return null;
    const { documento_numero: documentoNumero, valor_total: valorTotal, ...resto } = linha;
    return { ...resto, documentoNumero, valorTotal: Dinheiro.deTexto(valorTotal) };
  }

  /**
   * O título com parcelas, baixas, rateio, anexos ativos, nota fiscal e aprovação; `null` se não é desta
   * empresa. Uma consulta por parte, todas pela chave do título (sem N+1).
   */
  async obterCompleto(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDoTitulo | null> {
    const [cabecalho] = z.array(LinhaDoTitulo).parse(
      await tx.$queryRaw<unknown[]>`
        SELECT t.id, t.tipo, t.status, t.pessoa_id, p.nome AS pessoa_nome, t.descricao,
               t.documento_numero, t.linha_digitavel, to_char(t.competencia, 'YYYY-MM') AS competencia,
               t.valor_total::text AS valor_total, t.criado_por, t.aprovado_em, t.cancelado_motivo,
               t.created_at AS criado_em, t.versao,
               ${DADOS_DE_PAGAMENTO_MUDARAM} AS dados_de_pagamento_mudaram
          FROM titulos t
          JOIN pessoas p ON p.organizacao_id = t.organizacao_id AND p.id = t.pessoa_id
         WHERE t.organizacao_id = ${chave.organizacaoId}::uuid AND t.id = ${chave.id}::uuid`,
    );
    if (cabecalho === undefined) return null;
    const parcelas = await this.parcelasDo(tx, chave);
    const baixas = await this.baixasDo(tx, chave);
    const rateio = await this.rateioDo(tx, chave);
    const anexos = await this.anexosDo(tx, chave);
    const notaFiscal = await this.notaDo(tx, chave);
    const aprovacao = await this.aprovacaoDo(tx, chave);
    return { ...cabecalhoDe(cabecalho), parcelas, baixas, rateio, anexos, notaFiscal, aprovacao };
  }

  /** `obterCompleto` do título travado nesta transação: sumir seria defeito nosso. */
  async relerTravado(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDoTitulo> {
    const dados = await this.obterCompleto(tx, chave);
    if (dados === null) throw new Error('Título travado não encontrado na mesma transação.');
    return dados;
  }

  private async parcelasDo(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDaParcela[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT p.id, p.numero, p.valor::text AS valor, p.valor_baixado::text AS valor_baixado,
             p.vencimento::text AS vencimento, p.data_programada::text AS data_programada,
             p.conta_prevista_id, p.status, p.multa_pct::text AS multa_pct,
             p.juros_mes_pct::text AS juros_mes_pct, p.desconto_valor::text AS desconto_valor,
             p.desconto_ate::text AS desconto_ate, p.versao, x.teto_aprovado, x.pendente
        FROM parcelas p
        LEFT JOIN (${excessosDoTitulo(chave)}) x ON x.parcela_id = p.id
       WHERE p.organizacao_id = ${chave.organizacaoId}::uuid AND p.titulo_id = ${chave.id}::uuid
       ORDER BY p.numero, p.id`;
    return z.array(LinhaDaParcela).parse(linhas).map(parcelaDe);
  }

  private async baixasDo(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDaBaixaDoTitulo[]> {
    const linhas = await tx.$queryRaw<unknown[]>(baixasDoTitulo(chave));
    return z.array(LinhaDaBaixaDoTitulo).parse(linhas).map(baixaDoTituloDe);
  }

  /** Na ordem do corpo: os ids das linhas nascem em ordem crescente (`RateiosRepository`). */
  private async rateioDo(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDaLinhaDoRateio[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT r.categoria_id, r.centro_custo_id, r.valor::text AS valor, r.percentual::text AS percentual,
             c.natureza
        FROM titulo_rateios r
        JOIN categorias c ON c.organizacao_id = r.organizacao_id AND c.id = r.categoria_id
       WHERE r.organizacao_id = ${chave.organizacaoId}::uuid AND r.titulo_id = ${chave.id}::uuid
       ORDER BY r.id`;
    return z.array(LinhaDoRateio).parse(linhas).map(linhaDoRateioDe);
  }

  /**
   * D58 (k): só os ativos, pela ordem do vínculo, com o arquivo (mesma empresa pela FK composta).
   * Projeção de leitura: o JOIN em `arquivos` aqui (e não um `ArquivosService` por anexo) evita o
   * N+1 no detalhe; nenhuma regra do módulo de arquivos é decidida nesta leitura.
   */
  private async anexosDo(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDoAnexo[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT x.id, x.tipo, x.movimentacao_id, x.created_at AS vinculado_em, x.vinculado_por,
             a.id AS arquivo_id, a.organizacao_id, a.chave_storage, a.mime, a.tamanho_bytes,
             a.categoria, a.enviado_por, a.confirmado_em, a.created_at AS arquivo_criado_em
        FROM titulo_anexos x
        JOIN arquivos a ON a.organizacao_id = x.organizacao_id AND a.id = x.arquivo_id
       WHERE x.organizacao_id = ${chave.organizacaoId}::uuid AND x.titulo_id = ${chave.id}::uuid
         AND x.desvinculado_em IS NULL
       ORDER BY x.created_at, x.id`;
    return z.array(LinhaDoAnexo).parse(linhas).map(anexoDe);
  }

  /**
   * Projeção de leitura, como os anexos: a última solicitação do título (maior número), com o que o
   * retrato diz. O excesso de uma parcela (`parcela_id`) não é a aprovação do título.
   */
  private async aprovacaoDo(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDaAprovacao | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT s.status, s.regra_id, s.regra_snapshot ->> 'nome' AS regra_nome, s.nivel_atual,
             jsonb_array_length(s.regra_snapshot -> 'niveis') AS quantidade_de_niveis,
             s.created_at AS aberta_em
        FROM (SELECT status, regra_id, regra_snapshot, nivel_atual, created_at
                FROM solicitacoes_aprovacao
               WHERE organizacao_id = ${chave.organizacaoId}::uuid AND titulo_id = ${chave.id}::uuid
                 AND parcela_id IS NULL
               ORDER BY numero DESC LIMIT 1) s
       WHERE s.regra_id IS NOT NULL`;
    const [linha] = z.array(LinhaDaAprovacao).parse(linhas);
    return linha === undefined ? null : aprovacaoDe(linha);
  }

  private async notaDo(tx: Tx, chave: ChaveDoTitulo): Promise<DadosDaNotaFiscal | null> {
    const linhas = await tx.$queryRaw<unknown[]>`
      SELECT ${COLUNAS_DA_NOTA}
        FROM notas_fiscais
       WHERE organizacao_id = ${chave.organizacaoId}::uuid AND titulo_id = ${chave.id}::uuid`;
    const [linha] = z.array(LinhaDaNota).parse(linhas);
    return linha === undefined ? null : notaDe(linha);
  }
}
