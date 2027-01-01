// S7.9c (QA) · as 7 regras da situação (D112) escritas do parecer, em TypeScript, sobre as linhas cruas das tabelas.
// Quem está conciliado sai do status da conciliação, não de `ativo`. Nada aqui vem do SQL das rotas.
import { dono } from '../../../infra/db/__tests__/cenario-de-cadastros.js';

export interface ContaNaFoto {
  readonly id: string;
  readonly tipo: string;
  readonly ativa: boolean;
}

export interface MovNaFoto {
  readonly id: string;
  readonly contaId: string;
  readonly data: string;
  readonly tipo: string;
  readonly sentido: string;
  readonly origem: string;
  /** Com sinal. */
  readonly centavos: bigint;
  readonly estornoDe: string | null;
  readonly parId: string | null;
}

export interface LinhaNaFoto {
  readonly id: string;
  readonly contaId: string;
  readonly importacaoId: string;
  readonly data: string;
  readonly centavos: bigint;
  readonly anulada: boolean;
}

export interface Foto {
  readonly contas: readonly ContaNaFoto[];
  readonly movs: readonly MovNaFoto[];
  readonly linhas: readonly LinhaNaFoto[];
  /** As ativas, com os ids dos dois lados. */
  readonly conciliacoes: readonly { readonly id: string; readonly itens: readonly string[] }[];
  /** Linhas e movimentações numa conciliação ativa. */
  readonly conciliados: ReadonlySet<string>;
}

type ComCentavos<T> = Omit<T, 'centavos'> & { readonly centavos: string };
const comCentavos = <T extends { readonly centavos: string }>(
  linha: T,
): Omit<T, 'centavos'> & { readonly centavos: bigint } => ({ ...linha, centavos: BigInt(linha.centavos) });

/** A empresa inteira, na ordem em que cada coisa nasceu. */
export async function fotoDa(empresa: string): Promise<Foto> {
  const contas = await dono.query<ContaNaFoto>(
    'select id, tipo, ativo as ativa from contas_financeiras where organizacao_id = $1 order by id',
    [empresa],
  );
  const movs = await dono.query<ComCentavos<MovNaFoto>>(
    `select m.id, m.conta_id as "contaId", m.data_efetiva::text as data, m.tipo, m.sentido, m.origem,
            (m.valor * case m.sentido when 'entrada' then 100 else -100 end)::bigint::text as centavos,
            m.estorno_de_id as "estornoDe", m.par_id as "parId"
       from movimentacoes m where m.organizacao_id = $1 order by m.created_at, m.sentido`,
    [empresa],
  );
  const linhas = await dono.query<ComCentavos<LinhaNaFoto>>(
    `select e.id, e.conta_id as "contaId", e.importacao_id as "importacaoId", e.data::text as data,
            (e.valor * 100)::bigint::text as centavos, e.anulada_em is not null as anulada
       from extrato_linhas e where e.organizacao_id = $1 order by e.created_at, e.posicao`,
    [empresa],
  );
  const conciliacoes = await dono.query<{ id: string; itens: string[] }>(
    `select c.id, array_agg(coalesce(i.extrato_linha_id, i.movimentacao_id)) as itens
       from conciliacoes c join conciliacao_itens i on i.conciliacao_id = c.id
      where c.organizacao_id = $1 and c.status = 'ativa' group by c.id order by c.created_at`,
    [empresa],
  );
  return {
    contas: contas.rows,
    movs: movs.rows.map(comCentavos),
    linhas: linhas.rows.map(comCentavos),
    conciliacoes: conciliacoes.rows,
    conciliados: new Set(conciliacoes.rows.flatMap(({ itens }) => itens)),
  };
}

export interface Periodo {
  readonly inicio: string;
  readonly fim: string;
}

/** Da primeira à última linha não anulada, conciliadas inclusive. */
export function periodoNaFoto({ linhas }: Foto, contaId: string): Periodo | null {
  const datas = linhas
    .filter((linha) => linha.contaId === contaId && !linha.anulada)
    .map(({ data }) => data)
    .sort();
  const [inicio] = datas;
  const fim = datas.at(-1);
  return inicio === undefined || fim === undefined ? null : { inicio, fim };
}

export interface Julgada {
  /** A regra que decidiu, de 1 a 7. */
  readonly regra: number;
  readonly situacao: string;
}

function dentroDoPeriodo(foto: Foto, { contaId, data }: MovNaFoto): boolean {
  const periodo = periodoNaFoto(foto, contaId);
  return periodo !== null && data >= periodo.inicio && data <= periodo.fim;
}

/** A primeira regra que servir. */
export function julgar(foto: Foto, mov: MovNaFoto): Julgada {
  const estorno = foto.movs.find(({ estornoDe }) => estornoDe === mov.id);
  const doPar = [mov.estornoDe, estorno?.id].filter((id) => typeof id === 'string');
  const parLivre = doPar.length > 0 && !doPar.some((id) => foto.conciliados.has(id));
  const estornada = estorno !== undefined;
  const regras: readonly (readonly [boolean, string])[] = [
    [foto.conciliados.has(mov.id), 'conciliada'],
    [foto.contas.some(({ id, tipo }) => id === mov.contaId && tipo === 'caixa'), 'nao_precisa'],
    [parLivre, 'nao_precisa'],
    [mov.origem === 'conciliacao' && !estornada, 'pendente'],
    [mov.tipo === 'ajuste_saldo' && !estornada, 'nao_precisa'],
    [dentroDoPeriodo(foto, mov), 'pendente'],
    [true, 'sem_extrato'],
  ];
  const indice = regras.findIndex(([serve]) => serve);
  return { regra: indice + 1, situacao: regras[indice]?.[1] ?? '' };
}

export interface ContaNaReferencia extends ContaNaFoto {
  readonly periodo: Periodo | null;
  readonly linhas: number;
  readonly movs: number;
  readonly nascidas: number;
}

/** O que falta em cada conta, por id. */
export function pendentesNaFoto(foto: Foto): ContaNaReferencia[] {
  return foto.contas.map((conta) => {
    const pendentes = foto.movs.filter(
      (mov) => mov.contaId === conta.id && julgar(foto, mov).situacao === 'pendente',
    );
    return {
      ...conta,
      periodo: periodoNaFoto(foto, conta.id),
      linhas: foto.linhas.filter(
        ({ id, contaId, anulada }) => contaId === conta.id && !anulada && !foto.conciliados.has(id),
      ).length,
      movs: pendentes.length,
      nascidas: pendentes.filter(({ origem }) => origem === 'conciliacao').length,
    };
  });
}
