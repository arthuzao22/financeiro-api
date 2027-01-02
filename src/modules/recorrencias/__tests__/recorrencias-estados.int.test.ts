// S8.3c · pausar, retomar e cancelar no Postgres real (D119 b a d, g).
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { gerar } from '../../../infra/db/__tests__/cenario-de-recorrencias.js';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  agindo,
  auditoriasDa,
  bloquearEConfirmar,
  criada,
  gerarEm,
  HOJE,
  INICIO,
  ler,
  listaDe,
  mudar,
  noBanco,
  porBaixoDe,
  recorrenciaDe,
  recusaDe,
  retomadaDe,
  texto,
  titulosDe,
} from './apoio-das-recorrencias.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const LIMPO = { editores: [], bloqueio: null, confirmadaPor: null, justificativa: null };
const emDias = (dias: number): string => texto(HOJE.somarDias(dias));

interface Passado {
  readonly inicio: DataDeNegocio;
  readonly fim?: DataDeNegocio;
}

/** Como se tivesse sido criada há tempos, o que a rota não deixa: o dono do banco, sem os gatilhos. */
async function envelhecer(id: string, { inicio, fim }: Passado): Promise<void> {
  const conexao = await dono.connect();
  try {
    await conexao.query('begin');
    await conexao.query('set local session_replication_role = replica');
    await conexao.query(
      'update recorrencias set inicio = $2::date, proxima_data = $2::date, fim = $3::date where id = $1',
      [id, texto(inicio), fim?.paraTexto() ?? null],
    );
    const doValor = 'update recorrencia_valores set vigente_desde = $2::date where recorrencia_id = $1';
    await conexao.query(doValor, [id, texto(inicio)]);
    await conexao.query('commit');
  } finally {
    conexao.release(true);
  }
}

describe('pausar e retomar', () => {
  let app: Express;
  let ref: Referencias;
  let agir: ReturnType<typeof agindo>;
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
    agir = agindo(app, ref);
  });

  it('pausar limpa bloqueio e confirmação, guarda a próxima data e audita a justificativa', async () => {
    const r = await criada(app, ref);
    await bloquearEConfirmar(noBanco(ref, r.id));
    const pausada = recorrenciaDe(await agir(r.id, 'pausar', { versao: 3, justificativa: '  Férias  ' }));
    const acoesPermitidas = ['editar', 'alterar_valor', 'retomar', 'cancelar'];
    expect(pausada).toEqual({ ...r, status: 'pausada', gerarEm: null, versao: 4, acoesPermitidas });
    expect(await porBaixoDe(r.id)).toEqual(LIMPO);
    expect(recorrenciaDe(await ler(app, ref.sessao, `/${r.id}`))).toEqual(pausada);
    const naLista = listaDe(await ler(app, ref.sessao, '?status=pausada')).dados;
    expect(naLista).toMatchObject([{ id: r.id, acoesPermitidas }]);
    expect((await auditoriasDa(r.id)).slice(1)).toMatchObject([
      {
        acao: 'recorrencia.pausar',
        usuario: ref.usuarioId,
        antes: {
          status: 'ativa',
          versao: 3,
          proxima_data: texto(INICIO),
          bloqueio_codigo: 'possivel_duplicidade',
          duplicidade_confirmada_por: ref.usuarioId,
        },
        depois: { status: 'pausada', versao: 4, origem: 'painel', justificativa: 'Férias' },
      },
    ]);
  });

  it('retomar antes da data marcada: nada pulado, e volta como era', async () => {
    const r = await criada(app, ref);
    await agir(r.id, 'pausar', { versao: 1 });
    const retomada = retomadaDe(await agir(r.id, 'retomar', { versao: 2 }));
    expect(retomada).toEqual({ recorrencia: { ...r, versao: 3 }, datasPuladas: [], haMais: false });
  });

  it('retomar depois dela: segue da primeira a partir de hoje e devolve as puladas', async () => {
    const intervalo = { unidade: 'dias', quantidade: 10 };
    const r = await criada(app, ref, { frequencia: 'personalizada', intervalo });
    await envelhecer(r.id, { inicio: HOJE.somarDias(-25) });
    await agir(r.id, 'pausar', { versao: 1 });
    const { recorrencia, datasPuladas, haMais } = retomadaDe(await agir(r.id, 'retomar', { versao: 2 }));
    expect([recorrencia.status, recorrencia.proximaData]).toEqual(['ativa', emDias(5)]);
    expect([datasPuladas, haMais]).toEqual([[emDias(-25), emDias(-15), emDias(-5)], false]);
    const auditoria = (await auditoriasDa(r.id)).at(-1);
    expect(auditoria).toMatchObject({
      acao: 'recorrencia.retomar',
      antes: { status: 'pausada', versao: 2, proxima_data: emDias(-25) },
      depois: { proxima_data: emDias(5), datas_puladas: datasPuladas, ha_mais: false },
    });
  });

  it('com título gerado e valor novo na pausa: pula só o que venceu, e o valor é o de quando retomaria', async () => {
    const intervalo = { unidade: 'dias', quantidade: 10 };
    const r = await criada(app, ref, { frequencia: 'personalizada', intervalo, ocorrenciasMax: 2 });
    await envelhecer(r.id, { inicio: HOJE.somarDias(-25) });
    const geracao = { data: emDias(-25), proxima: emDias(-15) };
    const titulo = await gerar(noBanco(ref, r.id), geracao);
    await agir(r.id, 'pausar', { versao: 1 });
    const corpo = { versao: 2, valor: '1650.00', vigenteDesde: emDias(0) };
    expect((await mudar(app, ref.sessao, { metodo: 'post', url: `/${r.id}/valores`, corpo })).status).toBe(
      201,
    );
    const pausada = recorrenciaDe(await ler(app, ref.sessao, `/${r.id}`));
    expect([pausada.proximaData, pausada.valorAtual]).toEqual([emDias(-15), '1650.00']);

    const { recorrencia, datasPuladas } = retomadaDe(await agir(r.id, 'retomar', { versao: 3 }));
    expect(datasPuladas).toEqual([emDias(-15), emDias(-5)]);
    expect(recorrencia).toMatchObject({
      proximaData: emDias(5),
      valorAtual: '1650.00',
      ocorrenciasGeradas: 1,
    });
    const { dados } = titulosDe(await ler(app, ref.sessao, `/${r.id}/titulos`));
    expect(dados).toMatchObject([{ id: titulo, vencimento: emDias(-25), status: 'aberto' }]);
  });

  it('o término passou na pausa → 422, e retomar não aparece', async () => {
    const r = await criada(app, ref);
    await envelhecer(r.id, { inicio: HOJE.somarDias(-5), fim: HOJE.somarDias(-1) });
    const pausada = recorrenciaDe(await agir(r.id, 'pausar', { versao: 1 }));
    expect(pausada.acoesPermitidas).toEqual(['editar', 'alterar_valor', 'cancelar']);
    const recusa = recusaDe(await agir(r.id, 'retomar', { versao: 2 }));
    expect(recusa).toEqual([422, 'recorrencia_sem_proxima_data', {}]);
  });
});

describe('retomar a receber (D119 d, RN-17)', () => {
  it('pulando cobrança exige justificativa, e sem ela nada é gravado; sem pular, é opcional', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const agir = agindo(app, ref);
    const r = await criada(app, ref, { tipo: 'receber' });
    await agir(r.id, 'pausar', { versao: 1 });
    expect((await agir(r.id, 'retomar', { versao: 2 })).status).toBe(200);

    await envelhecer(r.id, { inicio: HOJE.somarDias(-1) });
    const pausada = recorrenciaDe(await agir(r.id, 'pausar', { versao: 3 }));
    for (const curta of [undefined, 'curta']) {
      const recusa = recusaDe(await agir(r.id, 'retomar', { versao: 4, justificativa: curta }));
      const detalhes = { minimo: 10, motivos: ['datas_puladas'] };
      expect(recusa).toEqual([422, 'justificativa_obrigatoria', detalhes]);
    }
    expect(recorrenciaDe(await ler(app, ref.sessao, `/${r.id}`))).toEqual(pausada);
    expect(await auditoriasDa(r.id)).toHaveLength(4);

    const justificativa = 'O cliente ficou sem o serviço';
    const retomada = retomadaDe(await agir(r.id, 'retomar', { versao: 4, justificativa }));
    expect(retomada.datasPuladas).toEqual([emDias(-1)]);
    const depois = { justificativa, datas_puladas: [emDias(-1)] };
    expect((await auditoriasDa(r.id)).at(-1)).toMatchObject({ acao: 'recorrencia.retomar', depois });
  });
});

describe('cancelar e estados que não aceitam', () => {
  let app: Express;
  let ref: Referencias;
  let agir: ReturnType<typeof agindo>;
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
    agir = agindo(app, ref);
  });

  it('cancelar a ativa tira próxima data, bloqueio e valor atual; o título gerado fica', async () => {
    const r = await criada(app, ref);
    const titulo = await gerarEm(noBanco(ref, r.id), INICIO);
    await bloquearEConfirmar(noBanco(ref, r.id));
    const cancelada = recorrenciaDe(await agir(r.id, 'cancelar', { versao: 3 }));
    expect(cancelada).toMatchObject({
      status: 'cancelada',
      proximaData: null,
      gerarEm: null,
      valorAtual: null,
      bloqueio: null,
      acoesPermitidas: [],
      valores: r.valores,
      versao: 4,
    });
    expect(await porBaixoDe(r.id)).toEqual(LIMPO);
    const { dados } = titulosDe(await ler(app, ref.sessao, `/${r.id}/titulos`));
    expect(dados).toMatchObject([{ id: titulo, status: 'aberto' }]);
    expect((await auditoriasDa(r.id)).at(-1)).toMatchObject({
      acao: 'recorrencia.cancelar',
      antes: {
        proxima_data: texto(INICIO.somarMeses(1)),
        bloqueio_codigo: 'possivel_duplicidade',
        duplicidade_confirmada_por: ref.usuarioId,
      },
      depois: { status: 'cancelada', proxima_data: null },
    });
  });

  it('transição que o estado não aceita → 409; cancelar vale na pausada e é definitivo', async () => {
    const r = await criada(app, ref);
    const invalida = async (acao: 'pausar' | 'retomar' | 'cancelar', versao: number): Promise<unknown> =>
      recusaDe(await agir(r.id, acao, { versao })).slice(0, 2);
    const recusada = [409, 'transicao_invalida'];
    expect(await invalida('retomar', 1)).toEqual(recusada);
    await agir(r.id, 'pausar', { versao: 1 });
    expect(await invalida('pausar', 2)).toEqual(recusada);
    expect(recorrenciaDe(await agir(r.id, 'cancelar', { versao: 2 })).status).toBe('cancelada');
    for (const acao of ['pausar', 'retomar', 'cancelar'] as const) {
      expect(await invalida(acao, 3)).toEqual(recusada);
    }
    expect(await auditoriasDa(r.id)).toHaveLength(3);
  });
});
