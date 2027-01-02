// S8.3a · POST /recorrencias, GET /recorrencias e GET /recorrencias/:id no Postgres real (D117).
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import { encerrarTudo, entrar, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { criarMembro, type OpcoesDoMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { referenciasExtras } from '../../titulos/__tests__/apoio-de-titulos.js';
import { type Referencias, referencias } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  auditoriasDa,
  corpoMinimo,
  criar,
  gravadasDa,
  HOJE,
  INICIO,
  ler,
  listaDe,
  recorrenciaDe,
  ROTA,
  texto,
} from './apoio-das-recorrencias.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** O código e os detalhes da recusa, com o status. */
async function recusa(app: Express, ref: Referencias, troca: object): Promise<unknown[]> {
  const resposta = await criar(app, ref.sessao, { corpo: { ...corpoMinimo(ref), ...troca } });
  const { codigo, detalhes } = erroDe(resposta);
  return [resposta.status, codigo, detalhes];
}

describe('criar e ver', () => {
  let app: Express;
  let ref: Referencias;
  beforeAll(async () => {
    app = novaApp();
    ref = await referencias(app);
  });

  it('a mínima nasce ativa, com a próxima data no início, e o GET devolve a mesma', async () => {
    const criada = await criar(app, ref.sessao, { corpo: corpoMinimo(ref) });
    expect(criada.status, JSON.stringify(criada.body)).toBe(201);
    const recorrencia = recorrenciaDe(criada);
    const inicio = texto(INICIO);
    expect(recorrencia).toMatchObject({
      tipo: 'pagar',
      status: 'ativa',
      pessoa: { id: ref.pessoaId, nome: 'Fornecedor X' },
      contaPrevistaId: null,
      competencia: 'mes_do_vencimento',
      encargos: null,
      intervalo: null,
      diaDeReferencia: null,
      inicio,
      fim: null,
      ocorrenciasMax: null,
      ocorrenciasGeradas: 0,
      antecedenciaDias: 0,
      proximaData: inicio,
      gerarEm: inicio,
      valorAtual: '1500.00',
      valores: [{ valor: '1500.00', vigenteDesde: inicio }],
      bloqueio: null,
      versao: 1,
    });
    expect(recorrenciaDe(await ler(app, ref.sessao, `/${recorrencia.id}`))).toEqual(recorrencia);
  });

  it('a completa guarda tudo, com o rateio na ordem enviada, e a auditoria traz o retrato (RN-18)', async () => {
    const rateio = [
      { categoriaId: ref.categorias[1], centroDeCustoId: ref.centroId, percentual: '33.3333' },
      { categoriaId: ref.categorias[0], centroDeCustoId: null, percentual: '60.0000' },
      { categoriaId: ref.categorias[1], centroDeCustoId: null, percentual: '6.6667' },
    ];
    const campos = {
      tipo: 'receber',
      contaPrevistaId: ref.contaId,
      competencia: 'mes_anterior',
      frequencia: 'personalizada',
      intervalo: { unidade: 'meses', quantidade: 2 },
      diaDeReferencia: 10,
      ocorrenciasMax: 12,
      antecedenciaDias: 15,
      rateio,
    };
    const encargos = { multa: '2', jurosAoMes: '1', desconto: '50', descontoDias: 5 };
    const corpo = { ...corpoMinimo(ref), ...campos, encargos };
    const criada = recorrenciaDe(await criar(app, ref.sessao, { corpo }));

    const gravados = { multa: '2.0000', jurosAoMes: '1.0000', desconto: '50.00', descontoDias: 5 };
    expect(criada).toMatchObject({
      ...campos,
      encargos: gravados,
      gerarEm: texto(INICIO.somarDias(-15)),
    });
    expect(recorrenciaDe(await ler(app, ref.sessao, `/${criada.id}`))).toEqual(criada);
    const valores = [{ valor: '1500.00', vigenteDesde: texto(INICIO) }];
    const comNatureza = rateio.map((linha) => ({ ...linha, natureza: 'despesa' }));
    const depois = { ...campos, encargos: gravados, pessoaId: ref.pessoaId, valores, rateio: comNatureza };
    const auditorias = await auditoriasDa(criada.id);
    expect(auditorias).toHaveLength(1);
    const usuario = ref.usuarioId;
    expect(auditorias).toMatchObject([{ acao: 'recorrencia.criar', usuario, antes: null, depois }]);
  });

  it('início hoje e no limite de 5 anos são aceitos', async () => {
    for (const inicio of [HOJE, HOJE.somarMeses(60)]) {
      const corpo = { ...corpoMinimo(ref), inicio: texto(inicio) };
      expect(recorrenciaDe(await criar(app, ref.sessao, { corpo })).proximaData).toBe(texto(inicio));
    }
  });

  it('a mesma chave devolve a mesma recorrência; com outro corpo, 409', async () => {
    const chave = novaChave('recorrencias');
    const corpo = corpoMinimo(ref);
    const antes = await gravadasDa(ref.empresa);
    const primeira = await criar(app, ref.sessao, { corpo, chave });
    const repetida = await criar(app, ref.sessao, { corpo, chave });
    expect([repetida.status, repetida.body]).toEqual([201, primeira.body]);
    const outra = await criar(app, ref.sessao, { corpo: { ...corpo, valor: '1.00' }, chave });
    expect([outra.status, erroDe(outra).codigo]).toEqual([409, 'idempotencia_conflito']);
    const umaAMais = (antes?.recorrencias ?? 0) + 1;
    expect(await gravadasDa(ref.empresa)).toEqual({ recorrencias: umaAMais, auditorias: umaAMais });
  });
});

describe('recusas da criação, sem gravar nada', () => {
  let app: Express;
  beforeAll(() => {
    app = novaApp();
  });

  it('422 recorrencia_invalida com o motivo', async () => {
    const ref = await referencias(app);
    const personalizada = (unidade: string, quantidade: number): object => ({
      frequencia: 'personalizada',
      intervalo: { unidade, quantidade },
    });
    const casos: [string, object][] = [
      ['inicio_no_passado', { inicio: texto(HOJE.somarDias(-1)) }],
      ['inicio_distante', { inicio: texto(HOJE.somarMeses(60).somarDias(2)) }],
      ['intervalo_obrigatorio', { frequencia: 'personalizada' }],
      ['intervalo_so_na_personalizada', { ...personalizada('dias', 10), frequencia: 'anual' }],
      ['intervalo_fora_da_faixa', personalizada('semanas', 53)],
      ['dia_de_referencia_so_em_meses', { frequencia: 'semanal', diaDeReferencia: 10 }],
      ['dia_de_referencia_diferente_do_inicio', { diaDeReferencia: 11 }],
      ['fim_e_quantidade', { fim: texto(INICIO), ocorrenciasMax: 1 }],
      ['fim_antes_do_inicio', { fim: texto(INICIO.somarDias(-1)) }],
    ];
    for (const [motivo, troca] of casos) {
      expect(await recusa(app, ref, troca)).toEqual([422, 'recorrencia_invalida', { motivo }]);
    }
    expect(await gravadasDa(ref.empresa)).toEqual({ recorrencias: 0, auditorias: 0 });
  });

  it('422 no rateio e nos encargos', async () => {
    const ref = await referencias(app);
    const [aluguel, energia] = ref.categorias;
    const linha = (categoriaId: string, percentual: string): object => ({ categoriaId, percentual });
    const encargos = (troca: object): object => ({ encargos: { multa: '2', jurosAoMes: '1', ...troca } });
    const casos: [string, object][] = [
      ['rateio_nao_fecha', { rateio: [linha(aluguel, '99.9999')] }],
      ['rateio_linha_repetida', { rateio: [linha(aluguel, '50'), linha(aluguel, '50')] }],
      ['rateio_linha_sem_valor', { valor: '0.01', rateio: [linha(aluguel, '50'), linha(energia, '50')] }],
      ['rateio_linha_sem_valor', { valor: '0.00' }],
      ['percentual_fora_da_faixa', encargos({ multa: '101' })],
      ['desconto_sem_data', encargos({ desconto: '5.00' })],
      ['data_sem_desconto', encargos({ descontoDias: 5 })],
      ['desconto_maior_que_parcela', encargos({ desconto: '1500.00', descontoDias: 5 })],
      ['desconto_antes_da_geracao', encargos({ desconto: '5.00', descontoDias: 5 })],
    ];
    for (const [esperado, troca] of casos) {
      const [status, codigo, detalhes] = await recusa(app, ref, troca);
      const obtido = codigo === 'encargos_invalidos' ? detalhes : { motivo: codigo };
      expect([status, obtido]).toEqual([422, { motivo: esperado }]);
    }
    expect(await gravadasDa(ref.empresa)).toEqual({ recorrencias: 0, auditorias: 0 });
  });

  it('D117 c: referência inativa, sintética ou de outra empresa → 422, como no título', async () => {
    const ref = await referencias(app);
    const outra = await referencias(app);
    const x = referenciasExtras;
    const naCategoria = (categoriaId: string): object => ({ rateio: [{ categoriaId, percentual: '100' }] });
    const noCentro = (centroDeCustoId: string): object => ({
      rateio: [{ categoriaId: ref.categorias[0], centroDeCustoId, percentual: '100' }],
    });
    const casos: [string, object][] = [
      ['pessoa_inexistente', { pessoaId: outra.pessoaId }],
      ['pessoa_inativa', { pessoaId: await x.pessoaInativa(ref) }],
      ['categoria_inexistente', naCategoria(outra.categorias[0])],
      ['categoria_inativa', naCategoria(await x.categoriaInativa(ref))],
      ['categoria_sintetica', naCategoria(await x.categoriaSintetica(ref))],
      ['centro_custo_inexistente', noCentro(outra.centroId)],
      ['centro_custo_inativo', noCentro(await x.centroInativo(ref))],
      ['conta_inexistente', { contaPrevistaId: outra.contaId }],
      ['conta_inativa', { contaPrevistaId: await x.contaInativa(ref) }],
    ];
    for (const [codigo, troca] of casos) {
      expect((await recusa(app, ref, troca)).slice(0, 2)).toEqual([422, codigo]);
    }
    expect(await gravadasDa(ref.empresa)).toEqual({ recorrencias: 0, auditorias: 0 });
  });

  it('400 de formato: campo desconhecido, empresa no corpo e id que não é UUID', async () => {
    const ref = await referencias(app);
    for (const troca of [{ status: 'pausada' }, { organizacaoId: ref.empresa }, { valor: 1500 }]) {
      expect((await recusa(app, ref, troca)).slice(0, 2)).toEqual([400, 'validacao']);
    }
    expect((await ler(app, ref.sessao, '/x')).status).toBe(400);
  });
});

describe('acesso', () => {
  it('401 sem sessão; 403 sem a permissão da rota; de outra empresa, 404', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const { id } = recorrenciaDe(await criar(app, ref.sessao, { corpo: corpoMinimo(ref) }));
    expect((await request(app).get(ROTA)).status).toBe(401);
    expect((await request(app).post(ROTA).send({})).status).toBe(401);

    const sessaoDe = async (opcoes: OpcoesDoMembro): ReturnType<typeof entrar> =>
      entrar(app, (await criarMembro(ref.empresa, opcoes)).email);
    const operador = await sessaoDe({ papel: 'operador' });
    const semCriar = await criar(app, operador, { corpo: corpoMinimo(ref) });
    expect([semCriar.status, erroDe(semCriar).codigo]).toEqual([403, 'sem_permissao']);
    expect((await ler(app, operador, `/${id}`)).status).toBe(200);
    const semVer = await sessaoDe({ papel: 'operador', negadas: ['titulos.ver'] });
    for (const url of ['', `/${id}`]) expect((await ler(app, semVer, url)).status).toBe(403);

    const outra = await referencias(app);
    for (const alheia of [id, novoUuidV7()]) {
      const resposta = await ler(app, outra.sessao, `/${alheia}`);
      expect([resposta.status, erroDe(resposta).codigo]).toEqual([404, 'nao_encontrado']);
    }
    expect(listaDe(await ler(app, outra.sessao)).dados).toEqual([]);
  });
});

describe('listar', () => {
  it('da mais nova à mais antiga, com filtros combinados e cursor', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const pessoaId = await referenciasExtras.outraPessoa(ref);
    const ids: string[] = [];
    for (const troca of [{}, { tipo: 'receber' }, { pessoaId }, { tipo: 'receber', pessoaId }]) {
      const corpo = { ...corpoMinimo(ref), ...troca };
      ids.push(recorrenciaDe(await criar(app, ref.sessao, { corpo })).id);
    }
    const [a = '', b = '', c = '', d = ''] = ids;
    const lidos = async (consulta: string): Promise<string[]> =>
      listaDe(await ler(app, ref.sessao, consulta)).dados.map(({ id }) => id);

    expect(await lidos('')).toEqual([d, c, b, a]);
    expect(await lidos('?status=ativa&tipo=pagar')).toEqual([c, a]);
    expect(await lidos(`?pessoaId=${pessoaId}&tipo=receber`)).toEqual([d]);
    expect(await lidos('?status=pausada')).toEqual([]);

    const primeira = listaDe(await ler(app, ref.sessao, '?limite=3'));
    expect(primeira.dados.map(({ id }) => id)).toEqual([d, c, b]);
    expect(primeira.dados[0]).toMatchObject({ valorAtual: '1500.00', proximaData: texto(INICIO) });
    const segunda = listaDe(
      await ler(app, ref.sessao, `?limite=3&cursor=${primeira.meta.proximoCursor ?? ''}`),
    );
    expect([segunda.dados.map(({ id }) => id), segunda.meta.proximoCursor]).toEqual([[a], null]);

    for (const consulta of ['?status=todas', '?cursor=x', '?limite=0', '?ordem=nome']) {
      expect((await ler(app, ref.sessao, consulta)).status).toBe(400);
    }
  });
});
