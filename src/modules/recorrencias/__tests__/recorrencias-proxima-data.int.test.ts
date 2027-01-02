// S8.3c · pular a próxima data e confirmar a duplicidade no Postgres real (D119 e, f).
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  agindo,
  auditoriasDa,
  bloquear,
  bloquearEConfirmar,
  criada,
  gerarEm,
  INICIO,
  ler,
  noBanco,
  porBaixoDe,
  recorrenciaDe,
  recusaDe,
  texto,
  titulosDe,
} from './apoio-das-recorrencias.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const SEGUINTE = INICIO.somarMeses(1);
const justificativa = 'O fornecedor deu o mês';
const naData = (versao: number, data = INICIO): object => ({ versao, data: texto(data), justificativa });
const LIMPO = { editores: [], bloqueio: null, confirmadaPor: null, justificativa: null };
const CURTA = [422, 'justificativa_obrigatoria', { minimo: 10 }];

describe('pular', () => {
  let app: Express;
  let ref: Referencias;
  let agir: ReturnType<typeof agindo>;
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
    agir = agindo(app, ref);
  });

  it('vai para a seguinte, limpa bloqueio e confirmação, e não registra editor nem gasta a quantidade', async () => {
    const r = await criada(app, ref, { ocorrenciasMax: 2 });
    await bloquearEConfirmar(noBanco(ref, r.id));
    const pulada = recorrenciaDe(await agir(r.id, 'pular', naData(3)));
    const proximaData = texto(SEGUINTE);
    expect(pulada).toEqual({ ...r, proximaData, gerarEm: proximaData, versao: 4 });
    expect(await porBaixoDe(r.id)).toEqual(LIMPO);
    expect((await auditoriasDa(r.id)).slice(1)).toEqual([
      {
        acao: 'recorrencia.pular_data',
        usuario: ref.usuarioId,
        antes: {
          proximaData: texto(INICIO),
          bloqueio: 'possivel_duplicidade',
          duplicidadeConfirmadaPor: ref.usuarioId,
          versao: 3,
        },
        depois: {
          proximaData,
          bloqueio: null,
          duplicidadeConfirmadaPor: null,
          versao: 4,
          data: texto(INICIO),
          justificativa,
        },
      },
    ]);
  });

  it('com título já gerado: pula a seguinte, e o título e a contagem ficam', async () => {
    const r = await criada(app, ref, { ocorrenciasMax: 2 });
    const titulo = await gerarEm(noBanco(ref, r.id), INICIO);
    const pulada = recorrenciaDe(await agir(r.id, 'pular', naData(1, SEGUINTE)));
    const proximaData = texto(INICIO.somarMeses(2));
    expect(pulada).toMatchObject({ status: 'ativa', proximaData, ocorrenciasGeradas: 1 });
    const { dados } = titulosDe(await ler(app, ref.sessao, `/${r.id}/titulos`));
    expect(dados).toMatchObject([{ id: titulo, vencimento: texto(INICIO), status: 'aberto' }]);
  });

  it('a última encerra: uma auditoria da pessoa, com data e justificativa, e a do encerramento', async () => {
    const r = await criada(app, ref, { fim: texto(SEGUINTE.somarDias(-1)) });
    await bloquear(noBanco(ref, r.id));
    const encerrada = recorrenciaDe(await agir(r.id, 'pular', naData(2)));
    expect(encerrada).toMatchObject({
      status: 'encerrada',
      proximaData: null,
      valorAtual: null,
      bloqueio: null,
      ocorrenciasGeradas: 0,
      acoesPermitidas: [],
      versao: 3,
    });
    const usuario = ref.usuarioId;
    const auditorias = (await auditoriasDa(r.id)).slice(1);
    expect(auditorias).toHaveLength(2);
    const depois: unknown = expect.objectContaining({
      data: texto(INICIO),
      justificativa,
      status: 'encerrada',
    });
    expect(auditorias).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ acao: 'recorrencia.encerrar', usuario }),
        expect.objectContaining({ acao: 'recorrencia.pular_data', usuario, depois }),
      ]),
    );
  });

  it('data que não é a próxima → 409 com ela; o job gerou no meio tempo, idem', async () => {
    const r = await criada(app, ref);
    const errada = recusaDe(await agir(r.id, 'pular', naData(1, SEGUINTE)));
    expect(errada).toEqual([409, 'recorrencia_data_divergente', { proximaData: texto(INICIO) }]);
    await gerarEm(noBanco(ref, r.id), INICIO);
    const atrasada = recusaDe(await agir(r.id, 'pular', naData(1)));
    expect(atrasada).toEqual([409, 'recorrencia_data_divergente', { proximaData: texto(SEGUINTE) }]);
    expect(await auditoriasDa(r.id)).toHaveLength(1);
  });

  it('pausada, cancelada e encerrada → 422; sem justificativa de 10 caracteres → 422', async () => {
    const r = await criada(app, ref, { fim: texto(INICIO) });
    for (const curta of [undefined, '  curta   ']) {
      const corpo = { ...naData(1), justificativa: curta };
      expect(recusaDe(await agir(r.id, 'pular', corpo))).toEqual(CURTA);
    }
    await agir(r.id, 'pausar', { versao: 1 });
    expect(recusaDe(await agir(r.id, 'pular', naData(2)))).toEqual([
      422,
      'recorrencia_nao_ativa',
      { status: 'pausada' },
    ]);
    await agir(r.id, 'cancelar', { versao: 2 });
    const cancelada = recusaDe(await agir(r.id, 'pular', naData(3)));
    expect(cancelada).toEqual([422, 'recorrencia_nao_ativa', { status: 'cancelada' }]);
    const outra = await criada(app, ref, { fim: texto(INICIO) });
    await agir(outra.id, 'pular', naData(1));
    const encerrada = recusaDe(await agir(outra.id, 'pular', naData(2)));
    expect(encerrada).toEqual([422, 'recorrencia_nao_ativa', { status: 'encerrada' }]);
  });
});

describe('confirmar duplicidade', () => {
  let app: Express;
  let ref: Referencias;
  let agir: ReturnType<typeof agindo>;
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
    agir = agindo(app, ref);
  });

  it('grava quem e por quê, solta o bloqueio e não gera nada (RN-17)', async () => {
    const r = await criada(app, ref);
    await bloquear(noBanco(ref, r.id));
    const bloqueada = recorrenciaDe(await ler(app, ref.sessao, `/${r.id}`));
    expect(bloqueada.acoesPermitidas).toEqual([...r.acoesPermitidas, 'confirmar_duplicidade']);
    const confirmada = recorrenciaDe(await agir(r.id, 'confirmar-duplicidade', naData(2)));
    expect(confirmada).toEqual({ ...r, versao: 3 });
    const confirmadaPor = ref.usuarioId;
    expect(await porBaixoDe(r.id)).toEqual({ editores: [], bloqueio: null, confirmadaPor, justificativa });
    expect((await auditoriasDa(r.id)).slice(1)).toEqual([
      {
        acao: 'recorrencia.confirmar_duplicidade',
        usuario: confirmadaPor,
        antes: { bloqueio: 'possivel_duplicidade', duplicidadeConfirmadaPor: null, versao: 2 },
        depois: {
          bloqueio: null,
          duplicidadeConfirmadaPor: confirmadaPor,
          versao: 3,
          data: texto(INICIO),
          justificativa,
        },
      },
    ]);
  });

  it('sem esse bloqueio → 422; outra data → 409; justificativa curta → 422', async () => {
    const r = await criada(app, ref);
    const nada = [422, 'recorrencia_sem_duplicidade_a_confirmar', {}];
    expect(recusaDe(await agir(r.id, 'confirmar-duplicidade', naData(1)))).toEqual(nada);
    await bloquear(noBanco(ref, r.id), 'conta_inativa');
    expect(recusaDe(await agir(r.id, 'confirmar-duplicidade', naData(2)))).toEqual(nada);
    await bloquear(noBanco(ref, r.id));
    const errada = recusaDe(await agir(r.id, 'confirmar-duplicidade', naData(3, SEGUINTE)));
    expect(errada).toEqual([409, 'recorrencia_data_divergente', { proximaData: texto(INICIO) }]);
    const corpo = { ...naData(3), justificativa: 'curta' };
    expect(recusaDe(await agir(r.id, 'confirmar-duplicidade', corpo))).toEqual(CURTA);
    expect((await porBaixoDe(r.id))?.confirmadaPor).toBeNull();
  });
});
