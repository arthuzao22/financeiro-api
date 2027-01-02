// S8.3b · POST /recorrencias/:id/valores e PATCH /recorrencias/:id/valores/:valorId no Postgres real (D116 f, D118 f).
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { DataDeNegocio } from '../../../domain/valores/data-de-negocio.js';
import { comoApp, dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { inserirValorDe, sessaoDe } from '../../../infra/db/__tests__/cenario-de-recorrencias.js';
import { cancelarTitulo } from '../../../infra/db/__tests__/cenario-de-titulos.js';
import { encerrarTudo, entrar, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import { ValorAlteradoSchema } from '../openapi/recorrencias.respostas.js';
import {
  auditoriasDa,
  bloquearEConfirmar,
  criada,
  gerarEm,
  INICIO,
  ler,
  mudar,
  noBanco,
  porBaixoDe,
  type Recorrencia,
  recorrenciaDe,
  recusaDe,
  texto,
} from './apoio-das-recorrencias.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

let app: Express;
let ref: Referencias;
beforeAll(() => {
  app = novaApp();
});

type Resposta = Awaited<ReturnType<typeof mudar>>;
const Alterado = z.object({ dados: ValorAlteradoSchema.strict() }).strict();

const incluir = async ({ id, versao }: Recorrencia, corpo: object): Promise<Resposta> =>
  mudar(app, ref.sessao, { metodo: 'post', url: `/${id}/valores`, corpo: { versao, ...corpo } });
const corrigir = async (r: Recorrencia, corpo: object, valorId = r.valores[0]?.id ?? ''): Promise<Resposta> =>
  mudar(app, ref.sessao, {
    metodo: 'patch',
    url: `/${r.id}/valores/${valorId}`,
    corpo: { versao: r.versao, ...corpo },
  });

async function alterada(r: Recorrencia, corpo: object): Promise<z.infer<typeof ValorAlteradoSchema>> {
  const resposta = await incluir(r, corpo);
  expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
  const { dados } = Alterado.parse(resposta.body);
  expect(recorrenciaDe(await ler(app, ref.sessao, `/${r.id}`))).toEqual(dados.recorrencia);
  return dados;
}

const noMes = (meses: number): DataDeNegocio => INICIO.somarMeses(meses);
const relida = async ({ id }: Recorrencia): Promise<Recorrencia> =>
  recorrenciaDe(await ler(app, ref.sessao, `/${id}`));

describe('valor com vigência', () => {
  beforeAll(async () => {
    ref = await referencias(app);
  });

  it('entra no histórico, sobe a versão, limpa o bloqueio e a confirmação, e é auditado', async () => {
    const r = await criada(app, ref);
    await bloquearEConfirmar(noBanco(ref, r.id));
    const vigenteDesde = texto(noMes(2));
    const dados = await alterada(await relida(r), { valor: '1800', vigenteDesde });
    expect(dados).toMatchObject({
      recorrencia: {
        versao: 4,
        valorAtual: '1500.00',
        bloqueio: null,
        valores: [{ valor: '1500.00' }, { valor: '1800.00', vigenteDesde }],
      },
      titulosGerados: [],
      haMais: false,
    });
    expect(await porBaixoDe(r.id)).toEqual({
      editores: [],
      bloqueio: null,
      confirmadaPor: null,
      justificativa: null,
    });
    expect((await auditoriasDa(r.id)).at(-1)).toMatchObject({
      acao: 'recorrencia.alterar_valor',
      antes: { valor: '1500.00', versao: 3, bloqueio: 'possivel_duplicidade' },
      depois: { valor: '1800.00', vigenteDesde, versao: 4, bloqueio: null },
    });
  });

  it('D117 f: devolve os gerados do período, por data, sem os cancelados, e nada neles muda', async () => {
    const r = await criada(app, ref);
    const alvo = noBanco(ref, r.id);
    const ids: string[] = [];
    for (const mes of [0, 1, 2, 3, 4]) ids.push(await gerarEm(alvo, noMes(mes)));
    await cancelarTitulo(ids[2] ?? '', 'cancelado no teste');
    const naVigenciaSeguinte = { valor: '3000', vigenteDesde: texto(noMes(4)) };
    await alterada(await relida(r), naVigenciaSeguinte);

    const { rows: antes } = await dono.query('select * from titulos where id = any($1) order by id', [ids]);
    const dados = await alterada(await relida(r), { valor: '2000', vigenteDesde: texto(noMes(1)) });
    const gerado = { valor: '100.00', status: 'aberto' };
    expect([dados.titulosGerados, dados.haMais]).toEqual([
      [
        { id: ids[1], vencimento: texto(noMes(1)), ...gerado },
        { id: ids[3], vencimento: texto(noMes(3)), ...gerado },
      ],
      false,
    ]);
    const { rows: depois } = await dono.query('select * from titulos where id = any($1) order by id', [ids]);
    expect(depois).toEqual(antes);
  });

  it('422 na vigência fora do período, repetida, no rateio e no desconto', async () => {
    const encargos = { multa: '0', jurosAoMes: '0', desconto: '50', descontoDias: 0 };
    const [a, b] = ref.categorias;
    const rateio = [
      { categoriaId: a, percentual: '0.01' },
      { categoriaId: b, percentual: '99.99' },
    ];
    const r = await criada(app, ref, { encargos, rateio, fim: texto(noMes(3)) });
    const invalida = (motivo: string): unknown[] => [422, 'recorrencia_invalida', { motivo }];
    const casos: [string, DataDeNegocio, unknown[]][] = [
      ['900', INICIO.somarDias(-1), invalida('vigencia_antes_do_inicio')],
      ['900', noMes(3).somarDias(1), invalida('vigencia_depois_do_fim')],
      ['900', INICIO, [422, 'recorrencia_vigencia_repetida', {}]],
      ['49.99', noMes(1), [422, 'rateio_linha_sem_valor', {}]],
      ['0', noMes(1), [422, 'rateio_linha_sem_valor', {}]],
    ];
    for (const [valor, desde, esperado] of casos) {
      expect(recusaDe(await incluir(r, { valor, vigenteDesde: texto(desde) }))).toEqual(esperado);
    }
    const simples = await criada(app, ref, { encargos });
    const doDesconto = [422, 'encargos_invalidos', { motivo: 'desconto_maior_que_parcela' }];
    expect(recusaDe(await incluir(simples, { valor: '50', vigenteDesde: texto(noMes(1)) }))).toEqual(
      doDesconto,
    );
    expect(recusaDe(await corrigir(simples, { valor: '50' }))).toEqual(doDesconto);
    expect(await relida(r)).toEqual(r);
  });

  it('D118 f: até 120 valores', async () => {
    const r = await criada(app, ref);
    const alvo = noBanco(ref, r.id);
    await comoApp(sessaoDe(alvo.e), async (x) => {
      for (let dia = 1; dia < 119; dia++) {
        await inserirValorDe(alvo, x, { vigente_desde: texto(INICIO.somarDias(dia)) });
      }
    });
    const { recorrencia } = await alterada(r, { valor: '900', vigenteDesde: texto(INICIO.somarDias(119)) });
    const recusa = await incluir(recorrencia, { valor: '900', vigenteDesde: texto(INICIO.somarDias(120)) });
    expect(recusaDe(recusa)).toEqual([422, 'recorrencia_limite_de_valores', { limite: 120 }]);
  });
});

describe('corrigir o valor', () => {
  beforeAll(async () => {
    ref = await referencias(app);
  });

  it('troca no lugar, com auditoria; o mesmo valor não grava', async () => {
    const r = await criada(app, ref);
    const corrigida = recorrenciaDe(await corrigir(r, { valor: '1550.5' }));
    expect(corrigida).toMatchObject({ versao: 2, valorAtual: '1550.50' });
    expect(corrigida.valores).toEqual([{ ...r.valores[0], valor: '1550.50' }]);
    expect(await relida(r)).toEqual(corrigida);
    expect(recorrenciaDe(await corrigir(corrigida, { valor: '1550.50' }))).toEqual(corrigida);
    const auditorias = await auditoriasDa(r.id);
    expect(auditorias).toHaveLength(2);
    expect(auditorias[1]).toMatchObject({
      acao: 'recorrencia.corrigir_valor',
      antes: { valor: '1500.00', versao: 1 },
      depois: { valor: '1550.50', vigenteDesde: texto(INICIO), valorId: r.valores[0]?.id, versao: 2 },
    });
  });

  it('D116 f: usado por um título, mesmo cancelado, não se corrige; o seguinte sim, e entra outro antes', async () => {
    const r = await criada(app, ref);
    await alterada(r, { valor: '1800', vigenteDesde: texto(noMes(1)) });
    await cancelarTitulo(await gerarEm(noBanco(ref, r.id), INICIO), 'cancelado no teste');
    const gerada = await relida(r);
    expect(recusaDe(await corrigir(gerada, { valor: '1' }))).toEqual([422, 'recorrencia_valor_ja_usado', {}]);
    const segundo = gerada.valores[1]?.id ?? '';
    expect(recorrenciaDe(await corrigir(gerada, { valor: '1700' }, segundo)).valorAtual).toBe('1700.00');
    const dados = await alterada(await relida(r), {
      valor: '1600',
      vigenteDesde: texto(INICIO.somarDias(1)),
    });
    expect(dados.recorrencia.valores.map(({ valor }) => valor)).toEqual(['1500.00', '1600.00', '1700.00']);
  });

  it('valor de outra recorrência → 404', async () => {
    const [r, outra] = [await criada(app, ref), await criada(app, ref)];
    const resposta = await corrigir(r, { valor: '10' }, outra.valores[0]?.id);
    expect(recusaDe(resposta).slice(0, 2)).toEqual([404, 'nao_encontrado']);
  });

  it('valor de outra empresa, na recorrência da própria → 404, e ele fica como estava', async () => {
    const r = await criada(app, ref);
    const vizinha = await referencias(app);
    const alheia = await criada(app, vizinha);
    const resposta = await corrigir(r, { valor: '10' }, alheia.valores[0]?.id);
    expect(recusaDe(resposta).slice(0, 2)).toEqual([404, 'nao_encontrado']);
    expect(recorrenciaDe(await ler(app, vizinha.sessao, `/${alheia.id}`))).toEqual(alheia);
  });
});

describe('RN-08 e RN-17', () => {
  beforeAll(async () => {
    ref = await referencias(app);
  });

  it('RN-08: quem muda o valor e não criou a recorrência fica registrado', async () => {
    const r = await criada(app, ref);
    const joao = await criarMembro(ref.empresa, { papel: 'financeiro' });
    const sessao = await entrar(app, joao.email);
    const corpo = { versao: 1, valor: '9000', vigenteDesde: texto(noMes(1)) };
    expect((await mudar(app, sessao, { metodo: 'post', url: `/${r.id}/valores`, corpo })).status).toBe(201);
    expect((await porBaixoDe(r.id))?.editores).toEqual([joao.usuarioId]);
  });

  it('RN-17: a receber, valor menor que o da data exige justificativa; maior, ou a pagar, não', async () => {
    const motivos = ['valor_reduzido'];
    const exigida = [422, 'justificativa_obrigatoria', { minimo: 10, motivos }];
    const r = await criada(app, ref, { tipo: 'receber' });
    const menor = { valor: '1499.99', vigenteDesde: texto(noMes(1)) };
    expect(recusaDe(await incluir(r, menor))).toEqual(exigida);
    expect(recusaDe(await corrigir(r, { valor: '1499.99' }))).toEqual(exigida);
    const justificativa = 'Desconto combinado no contrato';
    const { recorrencia } = await alterada(r, { ...menor, justificativa });
    expect((await auditoriasDa(r.id)).at(-1)).toMatchObject({ depois: { justificativa } });
    await alterada(recorrencia, { valor: '1499.99', vigenteDesde: texto(noMes(2)) });
    const aPagar = await criada(app, ref);
    await alterada(aPagar, menor);
  });
});
