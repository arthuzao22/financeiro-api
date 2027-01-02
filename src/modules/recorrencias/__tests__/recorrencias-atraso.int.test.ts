// S8.F1 · atraso longo na geração (D121): até 30 dias sai sozinha; depois, a pessoa gera ou pula as atrasadas.
// A liberação é conferida com o relógio do banco: os cenários começam no passado, e "hoje" é o de verdade.
import type { Express } from 'express';
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { type Colunas, criarRecorrencia } from '../../../infra/db/__tests__/cenario-de-recorrencias.js';
import { banco, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { existente } from '../../titulos/__tests__/apoio-de-titulos.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import { RecorrenciasRepository } from '../repositories/recorrencias.repository.js';
import {
  type AcaoNaRota,
  agindo,
  bloquear,
  criada,
  HOJE,
  INICIO,
  mudar,
  noBanco,
  porBaixoDe,
  recorrenciaDe,
  recusaDe,
  retomadaDe,
  texto,
} from './apoio-das-recorrencias.js';
import {
  ativar,
  auditadasEm,
  avisosNa,
  datasDa,
  gerarNoDia,
  naFilaDa,
  pedidosDa,
  situacaoDa,
  workerEm,
} from './apoio-da-geracao.js';

const app: Express = novaApp();
let ref: Referencias;
beforeEach(async () => {
  ref = await referencias(app);
});
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const BLOQUEIO = 'atraso_a_conferir';
const justificativa = 'Foram pagas por fora';
/** O dia a tantos dias de hoje. */
const dia = (dias: number): string => texto(HOJE.somarDias(dias));
const dias = (...quais: number[]): string[] => quais.map(dia);

/** R$ 100,00 toda semana, sem antecedência, desde `atraso` dias atrás. */
const semanal = async (atraso: number, troca: Colunas = {}): Promise<string> =>
  criarRecorrencia(noBanco(ref, '').e, {
    inicio: dia(-atraso),
    frequencia: 'semanal',
    antecedencia_dias: 0,
    ...troca,
  });

/** Já bloqueada pelo job, na versão 2. */
async function bloqueada(atraso: number, troca: Colunas = {}): Promise<string> {
  const id = await semanal(atraso, troca);
  await gerarNoDia(ref, id, HOJE);
  expect(await situacaoDa(id)).toMatchObject({ bloqueio: BLOQUEIO, versao: 2 });
  return id;
}

const agir = async (id: string, acao: AcaoNaRota, corpo: object): Promise<Response> =>
  agindo(app, ref)(id, acao, corpo);
const codigosDosAvisos = async (): Promise<unknown[]> =>
  (await avisosNa(ref)).map(({ dados }) => dados.codigo);

async function liberadoAte(id: string): Promise<string | null | undefined> {
  const { rows } = await dono.query<{ ate: string | null }>(
    'select atraso_liberado_ate::text as ate from recorrencias where id = $1',
    [id],
  );
  return rows[0]?.ate;
}

describe('o job (D121 a)', () => {
  it('30 dias: gera todas sozinho', async () => {
    const id = await semanal(30);
    await gerarNoDia(ref, id, HOJE);
    expect(await datasDa(id)).toEqual(dias(-30, -23, -16, -9, -2));
    expect(await avisosNa(ref)).toEqual([]);
  });

  it('31 dias: bloqueia, audita e avisa uma vez; nem a tarefa nem o job tentam de novo', async () => {
    const id = await bloqueada(31);
    const parada = { status: 'ativa', geradas: 0, proxima: dia(-31), bloqueio: BLOQUEIO, versao: 2 };
    await gerarNoDia(ref, id, HOJE.somarDias(1));
    // O job passa por todas as empresas: a falha de outra não interessa aqui.
    await Promise.allSettled([workerEm(HOJE).job()]);
    expect(await situacaoDa(id)).toEqual(parada);
    const aGerar = await banco.comSistema(async (tx) =>
      new RecorrenciasRepository().aGerar(tx, { ate: HOJE, apos: null, quantas: 10_000 }),
    );
    expect(aGerar.map((uma) => uma.id)).not.toContain(id);
    expect(await auditadasEm(id)).toEqual([
      {
        acao: 'recorrencia.bloquear',
        usuario: null,
        antes: { bloqueio: null, versao: 1 },
        depois: { bloqueio: BLOQUEIO, versao: 2, data: dia(-31), recusa: BLOQUEIO },
      },
    ]);
    const avisos = await avisosNa(ref);
    expect(avisos).toMatchObject([{ dados: { recorrenciaId: id, data: dia(-31), codigo: BLOQUEIO } }]);
    expect(avisos[0]?.corpo).toContain('atrasados há mais de 30 dias');
    expect(JSON.stringify(avisos)).not.toContain('100');
  });

  it('cadastro inválido que passa de 30 dias vira atraso a conferir, com outro aviso', async () => {
    const id = await semanal(31);
    await ativar('pessoas', ref.pessoaId, false);
    await gerarNoDia(ref, id, HOJE.somarDias(-1));
    expect(await situacaoDa(id)).toMatchObject({ bloqueio: 'cadastro_invalido', versao: 2 });
    await gerarNoDia(ref, id, HOJE);
    expect(await situacaoDa(id)).toMatchObject({ geradas: 0, bloqueio: BLOQUEIO, versao: 3 });
    expect(await codigosDosAvisos()).toEqual(['cadastro_invalido', BLOQUEIO]);
  });

  it('editar limpa o bloqueio e pede a geração, que bloqueia de novo sem repetir o aviso (D118 e)', async () => {
    const id = await bloqueada(35);
    const corpo = { versao: 2, contaPrevistaId: ref.contaId };
    recorrenciaDe(await mudar(app, ref.sessao, { metodo: 'patch', url: `/${id}`, corpo }));
    expect(await pedidosDa(id)).toBe(1);
    await gerarNoDia(ref, id, HOJE);
    expect(await situacaoDa(id)).toMatchObject({ geradas: 0, bloqueio: BLOQUEIO, versao: 4 });
    expect(await codigosDosAvisos()).toEqual([BLOQUEIO]);
  });
});

describe('gerar as atrasadas (D121 b)', () => {
  it('libera até hoje, pede a geração, e saem todas com o vencimento original', async () => {
    const id = await bloqueada(35);
    const liberada = recorrenciaDe(await agir(id, 'gerar-atrasadas', { versao: 2 }));
    expect(liberada).toMatchObject({ bloqueio: null, proximaData: dia(-35), versao: 3 });
    expect(liberada.acoesPermitidas).not.toContain('gerar_atrasadas');
    expect([await liberadoAte(id), await pedidosDa(id)]).toEqual([dia(0), 1]);
    expect((await auditadasEm(id)).at(-1)).toEqual({
      acao: 'recorrencia.gerar_atrasadas',
      usuario: ref.usuarioId,
      antes: { bloqueio: BLOQUEIO, atrasoLiberadoAte: null, versao: 2 },
      depois: { bloqueio: null, atrasoLiberadoAte: dia(0), versao: 3 },
    });
    await gerarNoDia(ref, id, HOJE);
    expect(await datasDa(id)).toEqual(dias(-35, -28, -21, -14, -7, 0));
    // A liberação não vale para as datas seguintes.
    await gerarNoDia(ref, id, HOJE.somarDias(7 + 31));
    expect(await situacaoDa(id)).toMatchObject({ geradas: 6, proxima: dia(7), bloqueio: BLOQUEIO });
  });

  it('RN-07b: para na que tem duplicidade; confirmada, segue com as outras', async () => {
    const id = await bloqueada(49);
    await existente(ref, { valor: '100.00', vencimento: dia(-42) });
    recorrenciaDe(await agir(id, 'gerar-atrasadas', { versao: 2 }));
    await gerarNoDia(ref, id, HOJE);
    expect(await datasDa(id)).toEqual(dias(-49));
    const situacao = await situacaoDa(id);
    expect(situacao).toMatchObject({ proxima: dia(-42), bloqueio: 'possivel_duplicidade' });
    const confirmar = { versao: situacao?.versao, data: dia(-42), justificativa };
    recorrenciaDe(await agir(id, 'confirmar-duplicidade', confirmar));
    expect(await liberadoAte(id)).toBe(dia(0));
    await gerarNoDia(ref, id, HOJE);
    expect(await datasDa(id)).toEqual(dias(-49, -42, -35, -28, -21, -14, -7, 0));
  });
});

describe('pular as atrasadas (D121 c)', () => {
  it('segue de hoje, devolve e audita as puladas, não gasta a quantidade e pede a geração', async () => {
    const id = await bloqueada(35, { ocorrencias_max: 2 });
    const corpo = { versao: 2, justificativa };
    const mudanca = {
      metodo: 'post',
      url: `/${id}/pular-atrasadas`,
      corpo,
      chave: novaChave('atraso'),
    } as const;
    const resposta = await mudar(app, ref.sessao, mudanca);
    const { recorrencia, datasPuladas, haMais } = retomadaDe(resposta);
    const puladas = dias(-35, -28, -21, -14, -7);
    expect([datasPuladas, haMais]).toEqual([puladas, false]);
    expect(recorrencia).toMatchObject({ status: 'ativa', bloqueio: null, proximaData: dia(0), versao: 3 });
    expect((await mudar(app, ref.sessao, mudanca)).body).toEqual(resposta.body);
    expect([await liberadoAte(id), await pedidosDa(id)]).toEqual([null, 1]);
    expect((await auditadasEm(id)).slice(1)).toEqual([
      {
        acao: 'recorrencia.pular_atrasadas',
        usuario: ref.usuarioId,
        antes: { bloqueio: BLOQUEIO, proximaData: dia(-35), versao: 2 },
        depois: {
          bloqueio: null,
          proximaData: dia(0),
          versao: 3,
          datasPuladas: puladas,
          haMais: false,
          ultimaDataPulada: dia(-7),
          totalDePuladas: 5,
          justificativa,
        },
      },
    ]);
    await gerarNoDia(ref, id, HOJE.somarDias(7));
    expect(await datasDa(id)).toEqual(dias(0, 7));
    expect(await situacaoDa(id)).toMatchObject({ status: 'encerrada', geradas: 2 });
  });

  it('a próxima ainda fora do prazo: não pede a geração', async () => {
    const id = await bloqueada(31);
    const { recorrencia } = retomadaDe(await agir(id, 'pular-atrasadas', { versao: 2, justificativa }));
    expect([recorrencia.proximaData, await pedidosDa(id)]).toEqual([dia(4), 0]);
  });

  it('sem data de hoje em diante: encerra', async () => {
    const id = await bloqueada(35, { fim: dia(-20) });
    const { recorrencia, datasPuladas } = retomadaDe(
      await agir(id, 'pular-atrasadas', { versao: 2, justificativa }),
    );
    expect(recorrencia).toMatchObject({ status: 'encerrada', proximaData: null, acoesPermitidas: [] });
    expect([datasPuladas, await pedidosDa(id)]).toEqual([dias(-35, -28, -21), 0]);
    const acoes = (await auditadasEm(id)).slice(1).map(({ acao }) => acao);
    expect(acoes.sort()).toEqual(['recorrencia.encerrar', 'recorrencia.pular_atrasadas']);
  });

  it('pular uma data só continua valendo, e as de até 30 dias saem', async () => {
    const id = await bloqueada(35);
    recorrenciaDe(await agir(id, 'pular', { versao: 2, data: dia(-35), justificativa }));
    await gerarNoDia(ref, id, HOJE);
    expect(await datasDa(id)).toEqual(dias(-28, -21, -14, -7, 0));
  });
});

describe('recusas', () => {
  it('sem o bloqueio de atraso → 422; versão velha → 409; sem justificativa → 422', async () => {
    const r = await criada(app, ref);
    const semAtraso = [422, 'recorrencia_sem_atraso_a_conferir', {}];
    await bloquear(noBanco(ref, r.id));
    for (const acao of ['gerar-atrasadas', 'pular-atrasadas'] as const) {
      const corpo = acao === 'pular-atrasadas' ? { justificativa } : {};
      expect(recusaDe(await agir(r.id, acao, { versao: 2, ...corpo }))).toEqual(semAtraso);
      const velha = recusaDe(await agir(r.id, acao, { versao: 1, ...corpo }));
      expect(velha).toEqual([409, 'estado_alterado', { versao: 2 }]);
    }
    const id = await bloqueada(35);
    const curta = recusaDe(await agir(id, 'pular-atrasadas', { versao: 2, justificativa: 'curta' }));
    expect(curta).toEqual([422, 'justificativa_obrigatoria', { minimo: 10 }]);
    expect((await agir(id, 'gerar-atrasadas', { versao: 2, ate: dia(0) })).status).toBe(400);
    expect(await situacaoDa(id)).toMatchObject({ bloqueio: BLOQUEIO, versao: 2 });
  });
});

describe('confirmar a duplicidade de uma data atrasada (D121 e)', () => {
  it('libera só aquela data: gera, e a seguinte com atraso longo bloqueia', async () => {
    const id = await semanal(45);
    await existente(ref, { valor: '100.00', vencimento: dia(-45) });
    await bloquear(noBanco(ref, id));
    recorrenciaDe(await agir(id, 'confirmar-duplicidade', { versao: 2, data: dia(-45), justificativa }));
    expect([await liberadoAte(id), await pedidosDa(id)]).toEqual([dia(-45), 1]);
    await gerarNoDia(ref, id, HOJE);
    expect(await datasDa(id)).toEqual(dias(-45));
    expect(await situacaoDa(id)).toMatchObject({ proxima: dia(-38), bloqueio: BLOQUEIO });
  });

  it('confirmada antes de vencer, não dispensa os 30 dias', async () => {
    const r = await criada(app, ref);
    await bloquear(noBanco(ref, r.id));
    const confirmar = { versao: 2, data: texto(INICIO), justificativa };
    recorrenciaDe(await agir(r.id, 'confirmar-duplicidade', confirmar));
    await gerarNoDia(ref, r.id, INICIO.somarDias(31));
    expect(await situacaoDa(r.id)).toMatchObject({ geradas: 0, bloqueio: BLOQUEIO, versao: 4 });
    expect(await porBaixoDe(r.id)).toMatchObject({ confirmadaPor: null, justificativa: null });
  });

  it('se a confirmação cai, o atraso continua liberado; data ainda por vencer não libera nada', async () => {
    const id = await semanal(45);
    await bloquear(noBanco(ref, id));
    recorrenciaDe(await agir(id, 'confirmar-duplicidade', { versao: 2, data: dia(-45), justificativa }));
    await ativar('pessoas', ref.pessoaId, false);
    await gerarNoDia(ref, id, HOJE);
    expect(await situacaoDa(id)).toMatchObject({ bloqueio: 'cadastro_invalido' });
    await ativar('pessoas', ref.pessoaId, true);
    await gerarNoDia(ref, id, HOJE);
    expect(await datasDa(id)).toEqual(dias(-45));

    const futura = await criada(app, ref);
    await bloquear(noBanco(ref, futura.id));
    const confirmar = { versao: 2, data: futura.proximaData, justificativa };
    recorrenciaDe(await agir(futura.id, 'confirmar-duplicidade', confirmar));
    expect(await liberadoAte(futura.id)).toBeNull();
  });
});

describe('editar passando por cima de datas vencidas (D121 f)', () => {
  const editar = async (id: string, corpo: object): Promise<Response> =>
    mudar(app, ref.sessao, { metodo: 'patch', url: `/${id}`, corpo });
  const puladas = {
    datasPuladas: dias(-35, -28, -21, -14, -7),
    haMais: false,
    ultimaDataPulada: dia(-7),
    totalDePuladas: 5,
  };
  const recusa = (...motivos: string[]): unknown[] => [
    422,
    'justificativa_obrigatoria',
    { minimo: 10, motivos },
  ];

  it('a receber: exige justificativa e audita as puladas; com desconto novo, os dois motivos', async () => {
    const id = await bloqueada(35, { tipo_titulo: 'receber' });
    const corpo = { versao: 2, inicio: dia(0) };
    expect(recusaDe(await editar(id, corpo))).toEqual(recusa('datas_puladas'));
    expect(recusaDe(await editar(id, { ...corpo, justificativa: 'curta' }))).toEqual(recusa('datas_puladas'));
    const encargos = { multa: '0', jurosAoMes: '0', desconto: '5.00', descontoDias: 0 };
    const comDesconto = recusaDe(await editar(id, { ...corpo, encargos }));
    expect(comDesconto).toEqual(recusa('desconto_criado_ou_aumentado', 'datas_puladas'));
    expect(await situacaoDa(id)).toMatchObject({ proxima: dia(-35), versao: 2 });
    const editada = recorrenciaDe(await editar(id, { ...corpo, justificativa }));
    expect(editada).toMatchObject({ proximaData: dia(0), bloqueio: null, versao: 3 });
    const depois = { proximaData: dia(0), justificativa, ...puladas };
    expect((await auditadasEm(id)).at(-1)).toMatchObject({ acao: 'recorrencia.editar', depois });
  });

  it('a receber e pausada: também exige, porque retomar já não pularia nada', async () => {
    const id = await semanal(35, { tipo_titulo: 'receber' });
    recorrenciaDe(await agir(id, 'pausar', { versao: 1 }));
    expect(recusaDe(await editar(id, { versao: 2, inicio: dia(0) }))).toEqual(recusa('datas_puladas'));
  });

  it('a pagar: não exige, mas audita as puladas', async () => {
    const id = await bloqueada(35);
    recorrenciaDe(await editar(id, { versao: 2, inicio: dia(0) }));
    expect((await auditadasEm(id)).at(-1)).toMatchObject({ depois: puladas });
  });

  it('a receber, com a data ainda por vencer: não exige nem fala em puladas', async () => {
    const r = await criada(app, ref, { tipo: 'receber' });
    recorrenciaDe(await editar(r.id, { versao: 1, inicio: texto(INICIO.somarDias(5)) }));
    expect((await auditadasEm(r.id)).at(-1)).not.toHaveProperty('depois.datasPuladas');
  });
});

describe('corridas pela trava da recorrência', () => {
  const liberar = (id: string) => async (): Promise<Response> => agir(id, 'gerar-atrasadas', { versao: 2 });
  const pular = (id: string) => async (): Promise<Response> =>
    agir(id, 'pular-atrasadas', { versao: 2, justificativa });
  const gerar = (id: string) => async (): Promise<void> => gerarNoDia(ref, id, HOJE);

  it('liberar na frente do job: saem todas; o job na frente: nada sai, e a liberação grava', async () => {
    const id = await bloqueada(35);
    const [liberada] = await naFilaDa(id, liberar(id), gerar(id));
    expect(liberada.status).toBe(200);
    expect(await situacaoDa(id)).toMatchObject({ geradas: 6, bloqueio: null });
    const outra = await bloqueada(36);
    const [, depois] = await naFilaDa(outra, gerar(outra), liberar(outra));
    expect(depois.status).toBe(200);
    expect(await situacaoDa(outra)).toMatchObject({ geradas: 0, bloqueio: null, versao: 3 });
  });

  it('o job bloqueia enquanto a pessoa espera: quem decidia sobre a leitura antiga relê (409)', async () => {
    const id = await semanal(35);
    const [, resposta] = await naFilaDa(id, gerar(id), async () =>
      agir(id, 'pular', { versao: 1, data: dia(-35), justificativa }),
    );
    expect(recusaDe(resposta)).toEqual([409, 'estado_alterado', { versao: 2 }]);
  });

  it('liberar e pular juntos: o primeiro vale, e o segundo recebe 409', async () => {
    const [a, b] = [await bloqueada(35), await bloqueada(36)];
    const pares = [await naFilaDa(a, liberar(a), pular(a)), await naFilaDa(b, pular(b), liberar(b))];
    for (const [primeira, segunda] of pares) {
      expect(primeira.status).toBe(200);
      expect(recusaDe(segunda)).toEqual([409, 'estado_alterado', { versao: 3 }]);
    }
    expect([await liberadoAte(a), await liberadoAte(b)]).toEqual([dia(0), null]);
  });
});
