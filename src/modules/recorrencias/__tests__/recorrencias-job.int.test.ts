// S8.4 · o job diário por todas as empresas e as corridas com a tarefa e com a pessoa (D120 d, i).
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { existente } from '../../titulos/__tests__/apoio-de-titulos.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import { agindo, criada, INICIO, mudar, recusaDe, texto } from './apoio-das-recorrencias.js';
import { datasDa, gerarNoDia, naFilaDa, situacaoDa, titulosNa, workerEm } from './apoio-da-geracao.js';

let app: Express;
let ana: Referencias;
let bruno: Referencias;
beforeAll(async () => {
  app = novaApp();
  ana = await referencias(app);
  bruno = await referencias(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const DATA = texto(INICIO);

/** Uma próxima data que a recorrência não produz: só por defeito, e por isso sem os gatilhos. */
async function estragar(id: string): Promise<void> {
  const conexao = await dono.connect();
  try {
    await conexao.query('begin');
    await conexao.query('set local session_replication_role = replica');
    await conexao.query('update recorrencias set proxima_data = proxima_data + 1 where id = $1', [id]);
    await conexao.query('commit');
  } finally {
    conexao.release(true);
  }
}

describe('job recorrencias.gerar', () => {
  it('uma falha e um bloqueio não impedem as outras; duas empresas não se misturam', async () => {
    const [quebrada, boa, bloqueada] = [
      await criada(app, ana, { valor: '1.00' }),
      await criada(app, ana, { valor: '2.00' }),
      await criada(app, ana, { valor: '3.00' }),
    ];
    const doBruno = await criada(app, bruno, { valor: '2.00' });
    await estragar(quebrada.id);
    await existente(ana, { valor: '3.00', vencimento: DATA });

    const { job, rastreador, log } = workerEm(INICIO.somarDias(1));
    await expect(job()).rejects.toThrow('falha(s)');
    const daAna = rastreador.erros.filter(({ contexto }) => contexto.organizacaoId === ana.empresa);
    expect(daAna.map(({ contexto }) => contexto)).toEqual([
      { job: 'recorrencias.gerar', organizacaoId: ana.empresa, recorrenciaId: quebrada.id },
    ]);
    expect(log.join('')).not.toContain('Aluguel');
    expect(await datasDa(quebrada.id)).toEqual([]);
    expect(await datasDa(boa.id)).toEqual([DATA]);
    expect(await situacaoDa(bloqueada.id)).toMatchObject({ bloqueio: 'possivel_duplicidade' });
    expect(await datasDa(doBruno.id)).toEqual([DATA]);
    expect([await titulosNa(ana), await titulosNa(bruno)]).toEqual([2, 1]);

    await expect(job()).rejects.toThrow('falha(s)');
    expect([await titulosNa(ana), await titulosNa(bruno)]).toEqual([2, 1]);
  });

  it('dois jobs e a tarefa ao mesmo tempo: um título por data, sem falha', async () => {
    const dela = await referencias(app);
    const r = await criada(app, dela, { valor: '10.00', frequencia: 'semanal', ocorrenciasMax: 3 });
    const dia = INICIO.somarDias(14);
    const tarefa = async (): Promise<void> => gerarNoDia(dela, r.id, dia);
    const jobs = [workerEm(dia), workerEm(dia)];
    // O job passa por todas as empresas: o que interessa é não falhar nesta.
    await Promise.all([tarefa(), tarefa(), Promise.allSettled(jobs.map(async ({ job }) => job()))]);
    const falhas = jobs.flatMap(({ rastreador }) => rastreador.erros);
    expect(falhas.filter(({ contexto }) => contexto.organizacaoId === dela.empresa)).toEqual([]);
    expect(await situacaoDa(r.id)).toMatchObject({ status: 'encerrada', geradas: 3, versao: 4 });
    expect(await titulosNa(dela)).toBe(3);
  });
});

describe('corridas pela trava da recorrência', () => {
  const agir = (): ReturnType<typeof agindo> => agindo(app, bruno);

  it('duas gerações na fila: a segunda lê a data seguinte e não faz nada', async () => {
    const r = await criada(app, bruno, { valor: '20.00' });
    const gerar = async (): Promise<void> => gerarNoDia(bruno, r.id, INICIO);
    await naFilaDa(r.id, gerar, gerar);
    expect(await situacaoDa(r.id)).toMatchObject({ geradas: 1, versao: 2 });
  });

  it.each(['cancelar', 'pausar'] as const)('%s na frente: nada sai', async (acao) => {
    const r = await criada(app, bruno, { valor: acao === 'pausar' ? '21.00' : '22.00' });
    const [resposta] = await naFilaDa(
      r.id,
      async () => agir()(r.id, acao, { versao: 1 }),
      async () => gerarNoDia(bruno, r.id, INICIO),
    );
    expect(resposta.status).toBe(200);
    expect(await datasDa(r.id)).toEqual([]);
  });

  it('a geração na frente: quem cancelava sobre a leitura antiga relê (409)', async () => {
    const r = await criada(app, bruno, { valor: '23.00' });
    const [, resposta] = await naFilaDa(
      r.id,
      async () => gerarNoDia(bruno, r.id, INICIO),
      async () => agir()(r.id, 'cancelar', { versao: 1 }),
    );
    expect(recusaDe(resposta)).toEqual([409, 'estado_alterado', { versao: 2 }]);
    expect(await datasDa(r.id)).toEqual([DATA]);
  });

  it('a edição na frente: o título sai com a descrição nova; atrás, relê (409)', async () => {
    const r = await criada(app, bruno, { valor: '26.00' });
    const editar = (versao: number, descricao: string) => async (): ReturnType<typeof mudar> =>
      mudar(app, bruno.sessao, { metodo: 'patch', url: `/${r.id}`, corpo: { versao, descricao } });
    const gerar = (dia: typeof INICIO) => async (): Promise<void> => gerarNoDia(bruno, r.id, dia);
    const [editada] = await naFilaDa(r.id, editar(1, 'Sala nova'), gerar(INICIO));
    expect(editada.status).toBe(200);
    const [, recusada] = await naFilaDa(r.id, gerar(INICIO.somarMeses(1)), editar(3, 'Outra'));
    expect(recusaDe(recusada)).toEqual([409, 'estado_alterado', { versao: 4 }]);
    const { rows } = await dono.query(
      `select t.descricao from titulos t join recorrencia_geracoes g on g.titulo_id = t.id
        where g.recorrencia_id = $1`,
      [r.id],
    );
    expect(rows).toEqual([{ descricao: 'Sala nova' }, { descricao: 'Sala nova' }]);
  });

  it('a correção do valor na frente: o título sai com o valor e o editor novos', async () => {
    const r = await criada(app, bruno, { valor: '24.00' });
    const url = `/${r.id}/valores/${r.valores[0]?.id ?? ''}`;
    const [resposta] = await naFilaDa(
      r.id,
      async () => mudar(app, bruno.sessao, { metodo: 'patch', url, corpo: { versao: 1, valor: '25.00' } }),
      async () => gerarNoDia(bruno, r.id, INICIO),
    );
    expect(resposta.status).toBe(200);
    const { rows } = await dono.query(
      `select t.valor_total::text as valor from titulos t join recorrencia_geracoes g on g.titulo_id = t.id
        where g.recorrencia_id = $1`,
      [r.id],
    );
    expect(rows).toEqual([{ valor: '25.00' }]);
  });
});
