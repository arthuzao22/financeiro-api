import { expect } from 'vitest';
import { montarGeracaoDeRecorrencias } from '../../../composicao/geracao-de-recorrencias.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { dono, esperarQuemEspera } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { criarLogger } from '../../../infra/logger.js';
import { RastreadorEmMemoria } from '../../../infra/observabilidade/__tests__/rastreador-em-memoria.js';
import { banco } from '../../auth/__tests__/cenario-de-auth.js';
import { type Comando, comPausa, quemEspera } from '../../titulos/__tests__/apoio-de-corridas.js';
import type { Referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import { texto } from './apoio-das-recorrencias.js';

// Apoio da geração (S8.4): o job e a tarefa da composição real, com o relógio parado no dia pedido. A API cria
// com o relógio real; o job passa por todas as empresas do banco de teste, e as conferências filtram a do teste.

export interface Worker {
  /** Uma recorrência, como a tarefa. */
  readonly gerar: (ref: Pick<Referencias, 'empresa'>, id: string) => Promise<void>;
  readonly job: () => Promise<void>;
  readonly rastreador: RastreadorEmMemoria;
  readonly log: string[];
}

/** Às 05h de Brasília do dia; `pagina` pequena faz o job ler em várias. */
export function workerEm(dia: DataDeNegocio, pagina = 2): Worker {
  const rastreador = new RastreadorEmMemoria();
  const log: string[] = [];
  const logger = criarLogger('info', { write: (linha) => void log.push(linha) });
  const agora = (): Date => new Date(`${texto(dia)}T08:00:00Z`);
  const { job, tarefa } = montarGeracaoDeRecorrencias({ banco, logger, rastreador }, { agora, pagina });
  return {
    gerar: async ({ empresa }, id) => tarefa.executar({ organizacaoId: empresa, id }),
    job: async () => {
      await job.executar();
    },
    rastreador,
    log,
  };
}

export const gerarNoDia = async (
  ref: Pick<Referencias, 'empresa'>,
  id: string,
  dia: DataDeNegocio,
): Promise<void> => workerEm(dia).gerar(ref, id);

export interface Gerado {
  readonly id: string;
  readonly data: string;
  readonly vencimento: string;
  readonly valor: string;
  readonly competencia: string;
  readonly status: string;
  readonly descontoAte: string | null;
}

/** Os títulos da recorrência, pela data, com a única parcela de cada um. */
export async function geradosDa(id: string): Promise<Gerado[]> {
  const { rows } = await dono.query<Gerado & Record<string, unknown>>(
    `select t.id, g.data_referencia::text as data, p.vencimento::text as vencimento, p.valor::text as valor,
            to_char(t.competencia, 'YYYY-MM') as competencia, t.status, p.desconto_ate::text as "descontoAte"
       from recorrencia_geracoes g
       join titulos t on t.id = g.titulo_id
       join parcelas p on p.titulo_id = t.id
      where g.recorrencia_id = $1 order by g.data_referencia`,
    [id],
  );
  return rows;
}

export const datasDa = async (id: string): Promise<string[]> =>
  (await geradosDa(id)).map(({ vencimento }) => vencimento);

export async function titulosNa({ empresa }: Pick<Referencias, 'empresa'>): Promise<number> {
  const { rows } = await dono.query<{ total: number }>(
    'select count(*)::int as total from titulos where organizacao_id = $1',
    [empresa],
  );
  return rows[0]?.total ?? 0;
}

export interface Situacao {
  readonly status: string;
  readonly geradas: number;
  readonly proxima: string | null;
  readonly bloqueio: string | null;
  readonly versao: number;
}

export async function situacaoDa(id: string): Promise<Situacao | undefined> {
  const { rows } = await dono.query<Situacao & Record<string, unknown>>(
    `select status, ocorrencias_geradas as geradas, proxima_data::text as proxima,
            bloqueio_codigo as bloqueio, versao
       from recorrencias where id = $1`,
    [id],
  );
  return rows[0];
}

export interface AvisoGravado {
  readonly usuario: string;
  readonly titulo: string;
  readonly corpo: string;
  readonly dados: Readonly<Record<string, string>>;
}

export async function avisosNa({ empresa }: Pick<Referencias, 'empresa'>): Promise<AvisoGravado[]> {
  const { rows } = await dono.query<AvisoGravado & Record<string, unknown>>(
    `select usuario_id as usuario, titulo, corpo, dados from notificacoes
      where organizacao_id = $1 and tipo = 'recorrencia_bloqueada' order by created_at, id`,
    [empresa],
  );
  return rows;
}

/** As auditorias da entidade, sem a da criação da recorrência. */
export async function auditadasEm(entidadeId: string): Promise<Record<string, unknown>[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `select acao, usuario_id as usuario, antes, depois from auditoria_logs
      where entidade_id = $1 and acao <> 'recorrencia.criar' order by created_at, id`,
    [entidadeId],
  );
  return rows;
}

/** Quantos pedidos de geração a recorrência pôs no outbox. */
export async function pedidosDa(id: string): Promise<number> {
  const { rows } = await dono.query<{ total: number }>(
    `select count(*)::int as total from eventos_outbox where tipo = 'recorrencia.a_gerar' and agregado_id = $1`,
    [id],
  );
  return rows[0]?.total ?? 0;
}

/** Como o cadastro faria; a recorrência não trava a inativação da pessoa nem da conta. */
export async function ativar(
  tabela: 'pessoas' | 'categorias' | 'contas_financeiras' | 'centros_custo',
  id: string,
  ativo: boolean,
): Promise<void> {
  const { rowCount } = await dono.query(`update ${tabela} set ativo = $2 where id = $1`, [id, ativo]);
  expect(rowCount).toBe(1);
}

type Acao<T> = () => Promise<T>;

/** `primeira` para na pausa, `segunda` entra na fila atrás dela; solta a pausa e espera as duas. */
export async function naFila<A, B>(pausa: Comando, primeira: Acao<A>, segunda: Acao<B>): Promise<[A, B]> {
  return comPausa([pausa], async ({ pid, soltar }) => {
    const naFrente = primeira();
    const pidDaPrimeira = await quemEspera(pid);
    const atras = segunda();
    await esperarQuemEspera(pidDaPrimeira);
    await soltar();
    return Promise.all([naFrente, atras]);
  });
}

/** As duas na fila da trava da recorrência, nesta ordem. */
export const naFilaDa = async <A, B>(id: string, primeira: Acao<A>, segunda: Acao<B>): Promise<[A, B]> =>
  naFila(['select 1 from recorrencias where id = $1 for no key update', [id]], primeira, segunda);

/** Tudo o que a geração grava na empresa, fora a própria recorrência. */
export async function gravadosNa({ empresa }: Pick<Referencias, 'empresa'>): Promise<unknown> {
  const { rows } = await dono.query(
    `select (select count(*)::int from titulos where organizacao_id = $1) as titulos,
            (select count(*)::int from parcelas where organizacao_id = $1) as parcelas,
            (select count(*)::int from titulo_rateios where organizacao_id = $1) as rateios,
            (select count(*)::int from solicitacoes_aprovacao where organizacao_id = $1) as solicitacoes,
            (select count(*)::int from recorrencia_geracoes where organizacao_id = $1) as geracoes,
            (select count(*)::int from notificacoes where organizacao_id = $1) as avisos,
            (select count(*)::int from auditoria_logs
              where organizacao_id = $1 and usuario_id is null) as auditorias,
            (select count(*)::int from eventos_outbox
              where organizacao_id = $1 and tipo like 'aprovacao.%') as eventos`,
    [empresa],
  );
  return rows[0];
}

export const NADA_GRAVADO = {
  titulos: 0,
  parcelas: 0,
  rateios: 0,
  solicitacoes: 0,
  geracoes: 0,
  avisos: 0,
  auditorias: 0,
  eventos: 0,
};
