// S5.6a · migration 07e notificacoes_deduplicacao (P-29, D60 h): a coluna gerada acompanha
// `dados.deduplicacao`, ninguém grava nela, o app a lê sob o RLS e o índice atende às duas buscas.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { Banco } from '../banco.js';
import {
  comoApp,
  criarEmpresa,
  criarUsuario,
  dono,
  encerrarPools,
  type ContextoApp,
} from './cenario-de-cadastros.js';
import { criarMembro } from './cenario-de-aprovacoes.js';

const banco = new Banco(process.env.TEST_DATABASE_URL ?? '');

afterAll(async () => {
  await banco.encerrar();
  await encerrarPools();
});

interface Destino {
  readonly organizacaoId: string | null;
  readonly usuarioId: string;
}

async function novoDestino(): Promise<Destino & { readonly organizacaoId: string }> {
  const organizacaoId = await criarEmpresa();
  return { organizacaoId, usuarioId: await criarMembro(organizacaoId) };
}

/** Pelo Client, como o worker grava. */
async function gravar(destino: Destino, dados: Record<string, string>): Promise<string> {
  const id = randomUUID();
  const linha = { id, ...destino, tipo: 'teste', titulo: 'Aviso', dados };
  await banco.comSistema(async (tx) => tx.notificacao.createMany({ data: [linha] }));
  return id;
}

async function colunaDe(id: string): Promise<unknown> {
  const { rows } = await dono.query<{ deduplicacao: string | null }>(
    `select deduplicacao from notificacoes where id = $1`,
    [id],
  );
  return rows[0]?.deduplicacao;
}

describe('notificacoes_deduplicacao: coluna gerada', () => {
  it('o INSERT do worker continua valendo e a coluna sai de dados.deduplicacao', async () => {
    const id = await gravar(await novoDestino(), { deduplicacao: 'a:n1', tituloId: 'x' });
    expect(await colunaDe(id)).toBe('a:n1');
  });

  it('aviso sem a chave fica com a coluna nula', async () => {
    expect(await colunaDe(await gravar(await novoDestino(), { tituloId: 'x' }))).toBeNull();
  });

  it('mudar dados muda a coluna', async () => {
    const id = await gravar(await novoDestino(), { deduplicacao: 'antes' });
    await dono.query(`update notificacoes set dados = '{"deduplicacao":"depois"}' where id = $1`, [id]);
    expect(await colunaDe(id)).toBe('depois');
  });

  it('gravar direto na coluna é recusado, até para o dono', async () => {
    const { organizacaoId, usuarioId } = await novoDestino();
    const inserir = `insert into notificacoes (id, organizacao_id, usuario_id, tipo, titulo, deduplicacao)
                     values ($1, $2, $3, 'teste', 'Aviso', 'forjada')`;
    const valores = [randomUUID(), organizacaoId, usuarioId];
    await expect(dono.query(inserir, valores)).rejects.toMatchObject({ code: '428C9' });
    const id = await gravar({ organizacaoId, usuarioId }, {});
    const mudar = dono.query(`update notificacoes set deduplicacao = 'forjada' where id = $1`, [id]);
    await expect(mudar).rejects.toMatchObject({ code: '428C9' });
  });
});

const COM_EMPRESA = `select id from notificacoes where organizacao_id = $1 and tipo = 'teste' and deduplicacao = $2`;
const SEM_EMPRESA = `select id from notificacoes where organizacao_id is null and tipo = 'teste' and deduplicacao = $1`;

async function achados(contexto: ContextoApp, consulta: string, valores: string[]): Promise<string[]> {
  const { rows } = await comoApp(contexto, async (conexao) =>
    conexao.query<{ id: string }>(consulta, valores),
  );
  return rows.map((linha) => linha.id);
}

/** Sem varredura sequencial, o plano só usa o índice se o RLS deixar a chave ser condição dele. */
async function planoDe(consulta: string, valores: string[]): Promise<string> {
  const { rows } = await comoApp({ sistema: true }, async (conexao) => {
    await conexao.query('set local enable_seqscan = off');
    return conexao.query<{ 'QUERY PLAN': string }>(`explain ${consulta}`, valores);
  });
  return rows.map((linha) => linha['QUERY PLAN']).join('\n');
}

describe('notificacoes_deduplicacao: busca do worker', () => {
  it('acha só o aviso da empresa pedida; o sem empresa tem o próprio ramo', async () => {
    const [a, b] = [await novoDestino(), await novoDestino()];
    const chave = randomUUID();
    const naA = await gravar(a, { deduplicacao: chave });
    const semEmpresa = await gravar({ organizacaoId: null, usuarioId: b.usuarioId }, { deduplicacao: chave });
    expect(await achados({ sistema: true }, COM_EMPRESA, [a.organizacaoId, chave])).toEqual([naA]);
    expect(await achados({ sistema: true }, COM_EMPRESA, [b.organizacaoId, chave])).toEqual([]);
    expect(await achados({ sistema: true }, SEM_EMPRESA, [chave])).toEqual([semEmpresa]);
  });

  it('o RLS vale também na busca pela coluna: colega e outra empresa não veem', async () => {
    const [a, b] = [await novoDestino(), await novoDestino()];
    const chave = randomUUID();
    const id = await gravar(a, { deduplicacao: chave });
    const colega = { ...a, usuarioId: await criarUsuario() };
    expect(await achados(a, COM_EMPRESA, [a.organizacaoId, chave])).toEqual([id]);
    expect(await achados(colega, COM_EMPRESA, [a.organizacaoId, chave])).toEqual([]);
    expect(await achados(b, COM_EMPRESA, [a.organizacaoId, chave])).toEqual([]);
  });

  it.each([
    ['com empresa', COM_EMPRESA, [randomUUID(), 'k']],
    ['sem empresa', SEM_EMPRESA, ['k']],
  ])('usa o índice sob o RLS, com a chave na condição (%s)', async (_nome, consulta, valores) => {
    const plano = await planoDe(consulta, valores);
    expect(plano).toContain('notificacoes_deduplicacao_ix');
    expect(plano).toMatch(/Index Cond: .*organizacao_id.*tipo.*deduplicacao = /);
  });
});
