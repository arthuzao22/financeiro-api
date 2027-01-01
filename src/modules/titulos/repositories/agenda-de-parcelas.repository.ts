import { z } from 'zod';
import type { LimitesDaJanela } from '../../../domain/titulos/janela-da-agenda.js';
import { STATUS_DA_PARCELA, type StatusDaParcela } from '../../../domain/titulos/parcela.maquina.js';
import {
  STATUS_DO_TITULO,
  TIPOS_DO_TITULO,
  type StatusDoTitulo,
  type TipoDoTitulo,
} from '../../../domain/titulos/titulo.maquina.js';
import { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import type { Tx } from '../../../infra/db/banco.js';
import { Prisma } from '../../../infra/db/generated/client.js';
import { DADOS_DE_PAGAMENTO_MUDARAM } from './cadastro-alterado.sql.js';

/** Posição na agenda: vencimento e id da última parcela da página anterior. */
export interface PosicaoNaAgenda {
  readonly vencimento: string;
  readonly id: string;
}

export interface ConsultaDaAgenda {
  readonly organizacaoId: string;
  readonly status: readonly StatusDaParcela[];
  readonly tipo?: TipoDoTitulo | undefined;
  readonly pessoaId?: string | undefined;
  readonly vencimentoDe?: string | undefined;
  readonly vencimentoAte?: string | undefined;
  /** Nulo sem `janela`. */
  readonly janela: LimitesDaJanela | null;
  readonly apos: PosicaoNaAgenda | null;
  /** Lê um a mais para saber se há próxima página. */
  readonly quantos: number;
}

/** O título dono da parcela, como a agenda mostra. */
export interface TituloDaParcela {
  readonly id: string;
  readonly tipo: TipoDoTitulo;
  readonly status: StatusDoTitulo;
  readonly descricao: string;
  readonly documentoNumero: string | null;
  readonly pessoa: { readonly id: string; readonly nome: string };
  readonly quantidadeDeParcelas: number;
  readonly versao: number;
  /** Desde a primeira aprovação (D79), em qualquer tipo e status: o aviso é `cadastroAlterado`. */
  readonly dadosDePagamentoMudaram: boolean;
}

export interface DadosDaParcelaNaAgenda {
  readonly id: string;
  readonly numero: number;
  readonly valor: Dinheiro;
  readonly valorBaixado: Dinheiro;
  readonly vencimento: DataDeNegocio;
  readonly dataProgramada: DataDeNegocio | null;
  readonly contaPrevistaId: string | null;
  readonly status: StatusDaParcela;
  readonly versao: number;
  readonly titulo: TituloDaParcela;
}

const LinhaDaAgenda = z.object({
  id: z.uuid(),
  numero: z.number().int(),
  valor: z.string(),
  valor_baixado: z.string(),
  vencimento: z.string(),
  data_programada: z.string().nullable(),
  conta_prevista_id: z.uuid().nullable(),
  status: z.enum(STATUS_DA_PARCELA),
  versao: z.number().int(),
  titulo_id: z.uuid(),
  titulo_tipo: z.enum(TIPOS_DO_TITULO),
  titulo_status: z.enum(STATUS_DO_TITULO),
  titulo_versao: z.number().int(),
  descricao: z.string(),
  documento_numero: z.string().nullable(),
  pessoa_id: z.uuid(),
  pessoa_nome: z.string(),
  quantidade_de_parcelas: z.number().int(),
  dados_de_pagamento_mudaram: z.boolean(),
});

function parcelaDe(linha: z.infer<typeof LinhaDaAgenda>): DadosDaParcelaNaAgenda {
  return {
    id: linha.id,
    numero: linha.numero,
    valor: Dinheiro.deTexto(linha.valor),
    valorBaixado: Dinheiro.deTexto(linha.valor_baixado),
    vencimento: DataDeNegocio.deTexto(linha.vencimento),
    dataProgramada: linha.data_programada === null ? null : DataDeNegocio.deTexto(linha.data_programada),
    contaPrevistaId: linha.conta_prevista_id,
    status: linha.status,
    versao: linha.versao,
    titulo: {
      id: linha.titulo_id,
      tipo: linha.titulo_tipo,
      status: linha.titulo_status,
      descricao: linha.descricao,
      documentoNumero: linha.documento_numero,
      pessoa: { id: linha.pessoa_id, nome: linha.pessoa_nome },
      quantidadeDeParcelas: linha.quantidade_de_parcelas,
      versao: linha.titulo_versao,
      dadosDePagamentoMudaram: linha.dados_de_pagamento_mudaram,
    },
  };
}

const NADA = Prisma.empty;

function opcional(valor: string | undefined, fragmento: (valor: string) => Prisma.Sql): Prisma.Sql {
  return valor === undefined ? NADA : fragmento(valor);
}

function porTituloEPeriodo(consulta: ConsultaDaAgenda): Prisma.Sql {
  return Prisma.sql`
    ${opcional(consulta.tipo, (tipo) => Prisma.sql`AND t.tipo = ${tipo}`)}
    ${opcional(consulta.vencimentoDe, (de) => Prisma.sql`AND pa.vencimento >= ${de}::date`)}
    ${opcional(consulta.vencimentoAte, (ate) => Prisma.sql`AND pa.vencimento <= ${ate}::date`)}`;
}

/**
 * `hoje`/`semana`: `(venc >= d OR prog >= d) AND COALESCE(prog, venc) <= ate` reescrito como
 * `(venc >= d AND COALESCE(prog, venc) <= ate) OR (prog >= d AND prog <= ate)`. Equivalente: com
 * `prog` nulo o 2.º ramo some; com `prog` presente o COALESCE é `prog`. Cada ramo é um intervalo
 * fechado, o que permite usar o índice do vencimento e o `parcelas_data_programada_ix`.
 */
function pendenteAtePrevista(desde: string | undefined, ate: string | undefined): Prisma.Sql {
  if (desde !== undefined && ate !== undefined) {
    return Prisma.sql`AND (
      (pa.vencimento >= ${desde}::date AND COALESCE(pa.data_programada, pa.vencimento) <= ${ate}::date)
      OR (pa.data_programada >= ${desde}::date AND pa.data_programada <= ${ate}::date))`;
  }
  return Prisma.sql`
    ${opcional(desde, (data) => Prisma.sql`AND (pa.vencimento >= ${data}::date OR pa.data_programada >= ${data}::date)`)}
    ${opcional(ate, (data) => Prisma.sql`AND COALESCE(pa.data_programada, pa.vencimento) <= ${data}::date`)}`;
}

/**
 * As janelas só olham parcelas que ainda devem (o validator barra outra situação). Literal fixo, não
 * parâmetro: no plano genérico do Postgres só um literal prova o predicado dos índices parciais
 * (`status IN ('aberta','parcial')`); o `= ANY($1)` da situação continua estreitando (ex.: só `aberta`).
 */
const SO_PARCELAS_QUE_DEVEM = Prisma.sql`AND pa.status IN ('aberta', 'parcial')`;

/**
 * D55 (h), espelho de `caiNaJanela` (`domain/titulos/janela-da-agenda.ts`): vencimento antes de;
 * vencimento **ou** data programada a partir de; data prevista (`COALESCE`) até.
 */
function porJanela(limites: LimitesDaJanela | null): Prisma.Sql {
  if (limites === null) return NADA;
  const antesDe = limites.vencimentoAntesDe?.paraTexto();
  return Prisma.sql`
    ${SO_PARCELAS_QUE_DEVEM}
    ${opcional(antesDe, (data) => Prisma.sql`AND pa.vencimento < ${data}::date`)}
    ${pendenteAtePrevista(limites.pendenteDesde?.paraTexto(), limites.previstaAte?.paraTexto())}`;
}

function aposA(apos: PosicaoNaAgenda | null): Prisma.Sql {
  if (apos === null) return NADA;
  return Prisma.sql`AND (pa.vencimento, pa.id) > (${apos.vencimento}::date, ${apos.id}::uuid)`;
}

interface Recorte {
  readonly organizacaoId: string;
  readonly pessoaId?: string | undefined;
}

/**
 * Parcela e título da empresa. Com a empresa do parâmetro nas duas pontas e a estatística de antes de ela entrar, o
 * banco espera 1 registro dela por tabela e relê todos os títulos a cada parcela. Sem a pessoa, o título é buscado só
 * pela chave: o `IS TRUE` confere a empresa sem oferecê-la ao índice. Com a pessoa, os títulos dela vêm antes, à
 * parte (`OFFSET 0`), e as parcelas são buscadas por eles.
 */
function parcelasComTitulo({ organizacaoId, pessoaId }: Recorte): Prisma.Sql {
  if (pessoaId === undefined) {
    return Prisma.sql`
      (SELECT * FROM parcelas WHERE organizacao_id = ${organizacaoId}::uuid) pa
      JOIN titulos t ON t.id = pa.titulo_id AND (t.organizacao_id = pa.organizacao_id) IS TRUE`;
  }
  return Prisma.sql`
      (SELECT * FROM titulos
        WHERE organizacao_id = ${organizacaoId}::uuid AND pessoa_id = ${pessoaId}::uuid OFFSET 0) t
      JOIN parcelas pa ON pa.organizacao_id = t.organizacao_id AND pa.titulo_id = t.id`;
}

/** As colunas da agenda e os JOINs, só da empresa dada; quem chama acrescenta o resto do WHERE. */
function selecionarDa(recorte: Recorte): Prisma.Sql {
  return Prisma.sql`
    SELECT pa.id, pa.numero, pa.valor::text AS valor, pa.valor_baixado::text AS valor_baixado,
           pa.vencimento::text AS vencimento, pa.data_programada::text AS data_programada,
           pa.conta_prevista_id, pa.status, pa.versao,
           t.id AS titulo_id, t.tipo AS titulo_tipo, t.status AS titulo_status,
           t.versao AS titulo_versao, t.descricao, t.documento_numero, p.id AS pessoa_id, p.nome AS pessoa_nome,
           ${DADOS_DE_PAGAMENTO_MUDARAM} AS dados_de_pagamento_mudaram,
           (SELECT count(*)::int FROM parcelas q
             WHERE q.organizacao_id = t.organizacao_id AND q.titulo_id = t.id
               AND (q.status <> 'cancelada' OR t.status = 'cancelado')) AS quantidade_de_parcelas
      FROM ${parcelasComTitulo(recorte)}
      JOIN pessoas p ON p.id = t.pessoa_id AND (p.organizacao_id = t.organizacao_id) IS TRUE
     WHERE true`;
}

/**
 * Agenda por parcela (D53 i, D55 h), em `comTenant` e pela empresa no `WHERE`. Ordem (vencimento, id)
 * com cursor de linha, pelo índice `parcelas_agenda_ix`; com a pessoa, pelos títulos dela e
 * ordenada em memória. A quantidade de parcelas do título segue a
 * do resumo (no título cancelado, as canceladas contam).
 */
export class AgendaDeParcelasRepository {
  async listar(tx: Tx, consulta: ConsultaDaAgenda): Promise<DadosDaParcelaNaAgenda[]> {
    const linhas = await tx.$queryRaw<unknown[]>`
      ${selecionarDa(consulta)}
         AND pa.status = ANY(${[...consulta.status]}::text[])
         ${porTituloEPeriodo(consulta)} ${porJanela(consulta.janela)} ${aposA(consulta.apos)}
       ORDER BY pa.vencimento, pa.id
       LIMIT ${consulta.quantos}`;
    return z.array(LinhaDaAgenda).parse(linhas).map(parcelaDe);
  }

  /** Uma parcela como a agenda mostra (resposta do agendamento, D55 j); `null` se não é da empresa. */
  async obter(tx: Tx, organizacaoId: string, id: string): Promise<DadosDaParcelaNaAgenda | null> {
    const linhas = await tx.$queryRaw<unknown[]>`${selecionarDa({ organizacaoId })} AND pa.id = ${id}::uuid`;
    return z.array(LinhaDaAgenda).parse(linhas).map(parcelaDe)[0] ?? null;
  }
}
