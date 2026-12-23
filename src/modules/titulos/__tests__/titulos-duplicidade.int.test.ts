// S4.3 · POST /titulos: RN-07a (linha digitável) e RN-07b (pessoa + valor + vencimento) no Postgres
// real, cenários D1–D18 e L12–L15 do parecer do finance-analyst, as duas corridas (mesma linha →
// 201 + 409 pelo índice; mesma pessoa → 201 + 422 pela trava da pessoa) e a idempotência do reenvio
// confirmado. As parcelas existentes em estados que não nascem pela API (liquidada, cancelada,
// rejeitado) são gravadas como dono e levadas ao estado por UPDATE, como os gatilhos exigem.
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  comoDonoEmTransacao,
  dono,
  encerrarPools,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  baixarParcela,
  cancelarTitulo,
  inserirParcela,
  levarTituloA,
} from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { linhaBancaria } from '../../../domain/titulos/__tests__/montar-linha.js';
import { encerrarTudo, entrar, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  chave,
  contagensDa,
  corpoDe,
  criarComChave,
  criarPeloService,
  existente,
  referenciasExtras,
  serviceDeTitulos,
} from './apoio-de-titulos.js';
import { auditoriasDo, criar, referencias, tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** 1000.00 em 10/03/2027: o mesmo par da parcela existente padrão. */
const VALOR = '1000.00';
const VENCIMENTO = '2027-03-10';
/** Linha bancária de 1000.00 em 10/03/2027 (fator 1746). */
const linhaDe1000 = (livre?: string): string =>
  linhaBancaria({ fator: '1746', valor: '0000100000', ...(livre === undefined ? {} : { livre }) });

const confirmado = (corpo: object, justificativa = 'Nota fiscal 2'): object => ({
  ...corpo,
  confirmarDuplicidade: true,
  justificativa,
});

describe('RN-07b: possível duplicidade (pessoa + valor + vencimento)', () => {
  it('RN-07b D1: igual a uma parcela aberta → 422 possivel_duplicidade e nada gravado (nem auditoria)', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const { tituloId, parcelaId } = await existente(ref);
    const antes = await contagensDa(ref.empresa);

    const resposta = await criar(app, ref.sessao, corpoDe(ref, VALOR, VENCIMENTO));

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'possivel_duplicidade',
      detalhes: {
        haMais: false,
        existentes: [
          { tituloId, parcelaId, numero: 1, valor: VALOR, vencimento: VENCIMENTO, statusDoTitulo: 'aberto' },
        ],
      },
    });
    expect(antes).toEqual({ titulos: 1, parcelas: 1, rateios: 1, auditorias: 0 });
    expect(await contagensDa(ref.empresa)).toEqual(antes);
  });

  it('RN-07b D2/D3/D4: receber, outra pessoa, 1 centavo a mais ou 1 dia depois → 201', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    await existente(ref);
    const outra = await referenciasExtras.outraPessoa(ref);

    const receber = await criar(app, ref.sessao, { ...corpoDe(ref, VALOR, VENCIMENTO), tipo: 'receber' });
    const pessoaQ = await criar(app, ref.sessao, { ...corpoDe(ref, VALOR, VENCIMENTO), pessoaId: outra });
    const centavo = await criar(app, ref.sessao, corpoDe(ref, '1000.01', VENCIMENTO));
    const diaSeguinte = await criar(app, ref.sessao, corpoDe(ref, VALOR, '2027-03-11'));

    expect([receber.status, pessoaQ.status, centavo.status, diaSeguinte.status]).toEqual([
      201, 201, 201, 201,
    ]);
  });

  it('RN-07b D52 g: receber igual a um receber da mesma pessoa → 422 possivel_duplicidade', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const { tituloId } = await existente(ref, { tipo: 'receber' });

    const resposta = await criar(app, ref.sessao, { ...corpoDe(ref, VALOR, VENCIMENTO), tipo: 'receber' });

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta)).toMatchObject({
      codigo: 'possivel_duplicidade',
      detalhes: { haMais: false, existentes: [{ tituloId, valor: VALOR, vencimento: VENCIMENTO }] },
    });
  });

  it('RN-07b D5/D6: parcela cancelada ou título cancelado não contam → 201', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const comParcelaCancelada = await existente(ref);
    const { tituloId, parcelaId } = comParcelaCancelada;
    await comoDonoEmTransacao(async (c) => {
      await c.query(`update parcelas set status = 'cancelada' where id = $1`, [parcelaId]);
      const nova = { organizacaoId: ref.empresa, tituloId, valor: VALOR, vencimento: '2027-12-10' };
      await inserirParcela(nova, c);
    });
    const cancelado = await existente(ref, { vencimento: '2027-04-10' });
    await cancelarTitulo(cancelado.tituloId);

    const d5 = await criar(app, ref.sessao, corpoDe(ref, VALOR, VENCIMENTO));
    const d6 = await criar(app, ref.sessao, corpoDe(ref, VALOR, '2027-04-10'));

    expect([d5.status, d6.status]).toEqual([201, 201]);
  });

  it('RN-07b D7: parcela liquidada conta → 422', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const { parcelaId } = await existente(ref);
    await baixarParcela(parcelaId, VALOR);

    const resposta = await criar(app, ref.sessao, corpoDe(ref, VALOR, VENCIMENTO));

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).detalhes).toMatchObject({ existentes: [{ parcelaId }] });
  });

  it('RN-07b D8: título rejeitado ou aguardando_aprovacao conta → 422 com o status do título', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const rejeitado = await existente(ref, { status: 'aguardando_aprovacao' });
    await levarTituloA(rejeitado.tituloId, 'rejeitado');
    await existente(ref, { status: 'aguardando_aprovacao', vencimento: '2027-04-10' });

    const r1 = await criar(app, ref.sessao, corpoDe(ref, VALOR, VENCIMENTO));
    const r2 = await criar(app, ref.sessao, corpoDe(ref, VALOR, '2027-04-10'));

    expect(erroDe(r1).detalhes).toMatchObject({ existentes: [{ statusDoTitulo: 'rejeitado' }] });
    expect(erroDe(r2).detalhes).toMatchObject({ existentes: [{ statusDoTitulo: 'aguardando_aprovacao' }] });
  });

  it('RN-07b D9: 3000.00 em 3 (10/02, 10/03, 10/04) com só a 2ª coincidindo → 422 só com ela', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const { parcelaId } = await existente(ref);
    const corpo = {
      ...corpoDe(ref, '3000.00', '2027-02-10'),
      parcelamento: {
        modo: 'partes_iguais',
        valorTotal: '3000.00',
        quantidade: 3,
        primeiroVencimento: '2027-02-10',
        intervalo: { unidade: 'meses', quantidade: 1 },
      },
    };

    const resposta = await criar(app, ref.sessao, corpo);

    expect(resposta.status).toBe(422);
    expect(erroDe(resposta).detalhes).toMatchObject({
      haMais: false,
      existentes: [{ parcelaId, vencimento: VENCIMENTO, valor: VALOR }],
    });
    expect(erroDe(resposta).detalhes.existentes).toHaveLength(1);
  });

  it('RN-07b D10: duas parcelas iguais no próprio corpo não disparam; o reenvio igual → 422 com as 2', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const corpo = {
      ...corpoDe(ref, VALOR, VENCIMENTO),
      parcelamento: {
        modo: 'manual',
        parcelas: [
          { valor: '500.00', vencimento: VENCIMENTO },
          { valor: '500.00', vencimento: VENCIMENTO },
        ],
      },
    };

    const primeiro = await criar(app, ref.sessao, corpo);
    const reenvio = await criar(app, ref.sessao, corpo);

    expect(primeiro.status).toBe(201);
    expect(reenvio.status).toBe(422);
    expect(erroDe(reenvio).detalhes).toMatchObject({
      haMais: false,
      existentes: [
        { tituloId: tituloDe(primeiro).id, numero: 1 },
        { tituloId: tituloDe(primeiro).id, numero: 2 },
      ],
    });
  });

  it('RN-07b RN-18 D11: confirmado com justificativa de 10 → 201; criar e confirmar_duplicidade na mesma transação', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const { tituloId, parcelaId } = await existente(ref);

    const resposta = await criar(app, ref.sessao, confirmado(corpoDe(ref, VALOR, VENCIMENTO), '1234567890'));

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
    const id = tituloDe(resposta).id;
    const auditorias = await auditoriasDo(id);
    expect(auditorias.map((a) => a.acao)).toEqual(['titulo.criar', 'titulo.confirmar_duplicidade']);
    expect(auditorias[0]?.depois).toMatchObject({ confirmouDuplicidade: true });
    expect(auditorias[1]?.depois).toEqual({
      justificativa: '1234567890',
      existentes: [{ tituloId, parcelaId, numero: 1, valor: VALOR, vencimento: VENCIMENTO }],
      haMais: false,
    });
    const { rows } = await dono.query<{ transacoes: number; usuarios: number }>(
      `select count(distinct x)::int as transacoes, count(distinct usuario_id)::int as usuarios
         from (select xmin::text as x, usuario_id from auditoria_logs where entidade_id = $1
               union all select xmin::text, criado_por from titulos where id = $1) linhas`,
      [id],
    );
    expect(rows[0]).toEqual({ transacoes: 1, usuarios: 1 });
  });

  it('RN-17 D12: justificativa de 9 ou ausente → 422 justificativa_obrigatoria; 501 → 400; nada gravado', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    await existente(ref);
    const antes = await contagensDa(ref.empresa);
    const corpo = corpoDe(ref, VALOR, VENCIMENTO);

    const nove = await criar(app, ref.sessao, confirmado(corpo, '123456789'));
    const ausente = await criar(app, ref.sessao, { ...corpo, confirmarDuplicidade: true });
    const longa = await criar(app, ref.sessao, confirmado(corpo, 'x'.repeat(501)));

    expect([nove.status, erroDe(nove).codigo]).toEqual([422, 'justificativa_obrigatoria']);
    expect([ausente.status, erroDe(ausente).codigo]).toEqual([422, 'justificativa_obrigatoria']);
    expect([longa.status, erroDe(longa).codigo]).toEqual([400, 'validacao']);
    expect(await contagensDa(ref.empresa)).toEqual(antes);
  });

  it('D13: confirmar sem titulos.confirmar_duplicidade (Operador) → 403 antes da justificativa', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    await existente(ref);
    const operador = await criarMembro(ref.empresa, { papel: 'operador' });
    const sessao = await entrar(app, operador.email);
    const corpo = corpoDe(ref, VALOR, VENCIMENTO);

    const semJustificativa = await criar(app, sessao, { ...corpo, confirmarDuplicidade: true });
    const comJustificativa = await criar(app, sessao, confirmado(corpo));

    for (const resposta of [semJustificativa, comJustificativa]) {
      expect(resposta.status).toBe(403);
      expect(erroDe(resposta)).toMatchObject({
        codigo: 'sem_permissao',
        detalhes: { permissao: 'titulos.confirmar_duplicidade' },
      });
    }
    expect((await contagensDa(ref.empresa)).titulos).toBe(1);
  });

  it('RN-18 D14: confirmar sem existente → 201 e auditoria confirmar_duplicidade com existentes []', async () => {
    const app = novaApp();
    const ref = await referencias(app);

    const resposta = await criar(app, ref.sessao, confirmado(corpoDe(ref, VALOR, VENCIMENTO)));

    expect(resposta.status).toBe(201);
    const auditorias = await auditoriasDo(tituloDe(resposta).id);
    expect(auditorias.map((a) => a.acao)).toEqual(['titulo.criar', 'titulo.confirmar_duplicidade']);
    expect(auditorias[1]?.depois).toEqual({ justificativa: 'Nota fiscal 2', existentes: [], haMais: false });
  });

  it('D15: justificativa sem confirmarDuplicidade: true → 400 em justificativa', async () => {
    const app = novaApp();
    const ref = await referencias(app);

    const resposta = await criar(app, ref.sessao, {
      ...corpoDe(ref, VALOR, VENCIMENTO),
      justificativa: 'Nota fiscal 2',
    });

    expect(resposta.status).toBe(400);
    expect(erroDe(resposta).detalhes).toMatchObject({ campos: [{ caminho: 'justificativa' }] });
  });

  it('RN-07b D16: 21 existentes → 20 no detalhe e haMais true; 20 → haMais false', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const existentes = [];
    for (let i = 0; i < 21; i += 1) existentes.push(await existente(ref));

    const vinteEUma = await criar(app, ref.sessao, corpoDe(ref, VALOR, VENCIMENTO));
    const ultima = existentes.at(-1);
    if (ultima !== undefined) await cancelarTitulo(ultima.tituloId);
    const vinte = await criar(app, ref.sessao, corpoDe(ref, VALOR, VENCIMENTO));

    expect(erroDe(vinteEUma).detalhes).toMatchObject({ haMais: true });
    expect(erroDe(vinteEUma).detalhes.existentes).toHaveLength(20);
    expect(erroDe(vinte).detalhes).toMatchObject({ haMais: false });
    expect(erroDe(vinte).detalhes.existentes).toHaveLength(20);
  });

  it('RN-07b D17: sem titulos.ver as existentes vêm sem descricao e documentoNumero', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    await existente(ref, { descricao: 'Segredo comercial' });
    const cego = await criarMembro(ref.empresa, { papel: 'operador', negadas: ['titulos.ver'] });
    const sessao = await entrar(app, cego.email);

    const resposta = await criar(app, sessao, corpoDe(ref, VALOR, VENCIMENTO));

    expect(resposta.status).toBe(422);
    const [item] = z.array(z.record(z.string(), z.unknown())).parse(erroDe(resposta).detalhes.existentes);
    expect(Object.keys(item ?? {}).sort()).toEqual(
      ['criadoEm', 'numero', 'parcelaId', 'statusDoTitulo', 'tituloId', 'valor', 'vencimento'].sort(),
    );
    expect(JSON.stringify(resposta.body)).not.toContain('Segredo comercial');
  });

  it('RN-07b D18: o mesmo par em outra empresa não conta → 201', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const outra = await referencias(app);
    await existente(outra);

    const resposta = await criar(app, ref.sessao, corpoDe(ref, VALOR, VENCIMENTO));

    expect(resposta.status).toBe(201);
  });
});

describe('RN-07a: linha digitável única entre os títulos não cancelados da empresa', () => {
  it('RN-07a L12: repetida em título aberto → 409 sem detalhes e nada gravado', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const linha = linhaDe1000();
    await existente(ref, { linhaDigitavel: linha, vencimento: '2027-05-10' });
    const antes = await contagensDa(ref.empresa);

    const resposta = await criar(app, ref.sessao, {
      ...corpoDe(ref, VALOR, VENCIMENTO),
      linhaDigitavel: linha,
    });

    expect(resposta.status).toBe(409);
    expect(erroDe(resposta)).toMatchObject({ codigo: 'linha_digitavel_duplicada', detalhes: {} });
    expect(JSON.stringify(resposta.body)).not.toContain(linha);
    expect(await contagensDa(ref.empresa)).toEqual(antes);
  });

  it('RN-07a L13: repetida só em título cancelado ou em outra empresa → 201', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const outra = await referencias(app);
    const linha = linhaDe1000();
    const cancelado = await existente(ref, { linhaDigitavel: linha, vencimento: '2027-05-10' });
    await cancelarTitulo(cancelado.tituloId);
    await existente(outra, { linhaDigitavel: linha });

    const resposta = await criar(app, ref.sessao, {
      ...corpoDe(ref, VALOR, VENCIMENTO),
      linhaDigitavel: linha,
    });

    expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  });

  it('RN-07a RN-07b L14: linha repetida e também possível duplicidade → 409 primeiro (não 422)', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const linha = linhaDe1000();
    await existente(ref, { linhaDigitavel: linha });

    const resposta = await criar(app, ref.sessao, {
      ...corpoDe(ref, VALOR, VENCIMENTO),
      linhaDigitavel: linha,
    });

    expect([resposta.status, erroDe(resposta).codigo]).toEqual([409, 'linha_digitavel_duplicada']);
  });

  it('RN-07a L15: o índice do banco barra a repetida mesmo sem a conferência prévia (23505 → 409)', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const outraPessoa = await referenciasExtras.outraPessoa(ref);
    const service = serviceDeTitulos({ semConferirLinha: true });
    const linha = linhaDe1000();
    await criarPeloService(service, ref, { ...corpoDe(ref, VALOR, VENCIMENTO), linhaDigitavel: linha });

    const segunda = criarPeloService(service, ref, {
      ...corpoDe(ref, VALOR, VENCIMENTO),
      pessoaId: outraPessoa,
      linhaDigitavel: linha,
    });

    await expect(segunda).rejects.toMatchObject({ codigo: 'linha_digitavel_duplicada' });
    expect(await contagensDa(ref.empresa)).toEqual({ titulos: 1, parcelas: 1, rateios: 1, auditorias: 1 });
  });
});

describe('Concorrência na criação (D52 j)', () => {
  it('RN-07a L15: corrida da mesma linha com pessoas diferentes → um 201 e um 409; só um título', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const outraPessoa = await referenciasExtras.outraPessoa(ref);
    const linha = linhaDe1000();
    const corpo = { ...corpoDe(ref, VALOR, VENCIMENTO), linhaDigitavel: linha };

    const respostas = await Promise.all([
      criar(app, ref.sessao, corpo),
      criar(app, ref.sessao, { ...corpo, pessoaId: outraPessoa }),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([201, 409]);
    const recusa = respostas.find((r) => r.status === 409);
    expect(recusa === undefined ? null : erroDe(recusa).codigo).toBe('linha_digitavel_duplicada');
    expect((await contagensDa(ref.empresa)).titulos).toBe(1);
  });

  it('RN-07b: corrida da mesma pessoa, valor e vencimento → um 201 e um 422 (trava da pessoa)', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const corpo = corpoDe(ref, VALOR, VENCIMENTO);

    const respostas = await Promise.all([criar(app, ref.sessao, corpo), criar(app, ref.sessao, corpo)]);

    expect(respostas.map((r) => r.status).sort()).toEqual([201, 422]);
    const recusa = respostas.find((r) => r.status === 422);
    expect(recusa === undefined ? null : erroDe(recusa).codigo).toBe('possivel_duplicidade');
    expect(await contagensDa(ref.empresa)).toEqual({ titulos: 1, parcelas: 1, rateios: 1, auditorias: 1 });
  });
});

describe('Idempotência do POST /titulos', () => {
  it('replay com a mesma chave e o mesmo corpo → a mesma resposta, sem gravar de novo', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const pedido = { corpo: corpoDe(ref, VALOR, VENCIMENTO), chave: chave() };

    const primeira = await criarComChave(app, ref.sessao, pedido);
    const replay = await criarComChave(app, ref.sessao, pedido);

    expect([primeira.status, replay.status]).toEqual([201, 201]);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(primeira.body);
    expect(await contagensDa(ref.empresa)).toEqual({ titulos: 1, parcelas: 1, rateios: 1, auditorias: 1 });
  });

  it('D52 h: 422 possivel_duplicidade e reenvio confirmado com a MESMA chave → 409 idempotencia_conflito', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    await existente(ref);
    const corpo = corpoDe(ref, VALOR, VENCIMENTO);
    const mesma = chave();

    const recusa = await criarComChave(app, ref.sessao, { corpo, chave: mesma });
    const reenvio = await criarComChave(app, ref.sessao, { corpo: confirmado(corpo), chave: mesma });
    const comOutraChave = await criarComChave(app, ref.sessao, { corpo: confirmado(corpo), chave: chave() });

    expect([recusa.status, erroDe(recusa).codigo]).toEqual([422, 'possivel_duplicidade']);
    expect([reenvio.status, erroDe(reenvio).codigo]).toEqual([409, 'idempotencia_conflito']);
    expect(comOutraChave.status).toBe(201);
    expect((await contagensDa(ref.empresa)).titulos).toBe(2);
  });

  it('a mesma chave e o mesmo corpo depois de 422 devolvem o mesmo 422 (sem nova consulta)', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    await existente(ref);
    const pedido = { corpo: corpoDe(ref, VALOR, VENCIMENTO), chave: chave() };

    const primeira = await criarComChave(app, ref.sessao, pedido);
    const replay = await criarComChave(app, ref.sessao, pedido);

    expect([primeira.status, replay.status]).toEqual([422, 422]);
    expect(replay.body).toEqual(primeira.body);
    expect((await contagensDa(ref.empresa)).titulos).toBe(1);
  });
});
