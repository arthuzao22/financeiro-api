// S4.4 · GET /titulos, /titulos/totais, /titulos/:id e /parcelas: smoke do backend no Postgres real.
// Filtros um a um, cursor com empates, bordas de dinheiro, fuso e janelas ficam com o QA.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { novoUuidV7 } from '../../../infra/ids/uuid-v7.js';
import {
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  ParcelaDaAgendaSchema,
  ResumoDoTituloSchema,
  TotaisDosTitulosSchema,
} from '../openapi/titulos.respostas.js';
import { ListarTitulosValidator } from '../validators/listar-titulos.validator.js';
import {
  type Consulta,
  consultaEm,
  empresaDeConsulta,
  gravarTitulo,
  HOJE_DA_BASE,
  idsEmOrdem,
  montarBase,
  type Relogio,
  todosOsTitulos,
  totaisEm,
  ZERADO,
} from './apoio-de-consultas.js';
import { corpoSimples, criar, referencias, tituloDe, TituloResposta } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Chave = 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6';

const Meta = z.object({ proximoCursor: z.string().nullable() });
const ListaDeTitulos = z.object({ dados: z.array(ResumoDoTituloSchema.strict()), meta: Meta }).strict();
const ListaDeParcelas = z.object({ dados: z.array(ParcelaDaAgendaSchema.strict()), meta: Meta }).strict();
const Totais = z.object({ dados: TotaisDosTitulosSchema.strict() }).strict();

async function ler(
  app: Parameters<typeof request>[0],
  sessao: SessaoWeb,
  url: string,
): Promise<request.Response> {
  return request(app)
    .get(`/api/v1${url}`)
    .set('Cookie', `sid=${sessao.sid}`)
    .set('X-CSRF-Token', sessao.csrf);
}

/** Duas parcelas de 33,33 e 66,67 (total 100,00) e a descrição com curinga literal. */
function corpoDeDuas(
  ref: Awaited<ReturnType<typeof referencias>>,
  descricao: string,
): Record<string, unknown> {
  return {
    ...corpoSimples(ref),
    descricao,
    documentoNumero: 'NF 7',
    parcelamento: {
      modo: 'manual',
      parcelas: [
        { valor: '33.33', vencimento: '2031-01-15' },
        { valor: '66.67', vencimento: '2031-02-15' },
      ],
    },
    rateio: { modo: 'valor', linhas: [{ categoriaId: ref.categorias[0], valor: '100.00' }] },
  };
}

describe('Consulta de títulos (S4.4)', () => {
  it('lista, totais, detalhe e agenda da empresa ativa; outra empresa não vê nada (404)', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const outra = await referencias(app);
    const criado = tituloDe(await criar(app, ref.sessao, corpoDeDuas(ref, 'Desconto de 50% no aluguel')));
    const outro = await criar(app, ref.sessao, {
      ...corpoSimples(ref),
      descricao: 'Desconto de 500 no aluguel',
    });
    expect(outro.status, JSON.stringify(outro.body)).toBe(201);
    await criar(app, outra.sessao, corpoDeDuas(outra, 'Desconto de 50% no aluguel'));

    const lista = ListaDeTitulos.parse((await ler(app, ref.sessao, '/titulos?busca=50%25')).body);
    expect(lista.dados.map((titulo) => titulo.id)).toEqual([criado.id]);
    expect(lista.dados[0]).toMatchObject({
      valorTotal: '100.00',
      valorBaixado: '0.00',
      saldo: '100.00',
      quantidadeDeParcelas: 2,
      parcelasLiquidadas: 0,
      proximoVencimento: '2031-01-15',
      vencido: false,
    });

    const pagina = ListaDeTitulos.parse((await ler(app, ref.sessao, '/titulos?limite=1')).body);
    expect(pagina.dados).toHaveLength(1);
    const proxima = await ler(app, ref.sessao, `/titulos?limite=1&cursor=${pagina.meta.proximoCursor ?? ''}`);
    expect(proxima.status, JSON.stringify(proxima.body)).toBe(200);
    const segunda = ListaDeTitulos.parse(proxima.body);
    expect(segunda.dados.map((titulo) => titulo.id)).toEqual([criado.id]);
    expect(segunda.meta.proximoCursor).toBeNull();

    const totais = Totais.parse((await ler(app, ref.sessao, '/titulos/totais')).body).dados;
    expect(totais.pagar).toEqual({
      quantidade: 2,
      valorTotal: '1600.00',
      valorBaixado: '0.00',
      saldo: '1600.00',
      saldoVencido: '0.00',
    });
    expect(totais.receber.quantidade).toBe(0);

    const detalhe = await ler(app, ref.sessao, `/titulos/${criado.id}`);
    expect(detalhe.status).toBe(200);
    expect(TituloResposta.parse(detalhe.body).dados).toEqual(criado);

    const agenda = ListaDeParcelas.parse(
      (await ler(app, ref.sessao, '/parcelas?vencimentoDe=2031-01-01&vencimentoAte=2031-01-31')).body,
    );
    expect(agenda.dados.map((parcela) => parcela.valor)).toEqual(['33.33']);
    expect(agenda.dados[0]?.titulo.quantidadeDeParcelas).toBe(2);

    const deOutra = await ler(app, outra.sessao, `/titulos/${criado.id}`);
    expect(deOutra.status).toBe(404);
    expect(erroDe(deOutra).codigo).toBe('nao_encontrado');
  });

  it('/titulos/totais não cai em /:id e janela com período → 400', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    expect((await ler(app, ref.sessao, '/titulos/totais')).status).toBe(200);
    const recusada = await ler(app, ref.sessao, '/parcelas?janela=hoje&vencimentoDe=2031-01-01');
    expect(recusada.status).toBe(400);
    expect(erroDe(recusada).codigo).toBe('validacao');
    const cursor = await ler(app, ref.sessao, '/titulos?cursor=lixo');
    expect(erroDe(cursor).codigo).toBe('cursor_invalido');
  });
});

// ---------------------------------------------------------------------------------------------
// QA · base T1–T6 do finance-analyst (hoje qua 10/03/2027 em São Paulo), pelo service com o
// relógio fixo: resumos exatos, cada filtro isolado e combinado, cursor estável e isolamento.
// ---------------------------------------------------------------------------------------------

type Montada = Awaited<ReturnType<typeof montarBase>>;

describe('Resumo dos títulos da base (D53 a, b; parecer do finance-analyst)', () => {
  let base: Montada;
  let a: Relogio;

  beforeAll(async () => {
    base = await montarBase();
    a = { e: base.e, agora: HOJE_DA_BASE };
  });

  it('D53 a, b: lista padrão (sem cancelado), do mais novo ao mais antigo: T6, T5, T3, T2, T1', async () => {
    const { T1, T2, T3, T5, T6 } = base.t;
    expect((await todosOsTitulos(a)).map((titulo) => titulo.id)).toEqual([T6, T5, T3, T2, T1]);
  });

  it('números exatos de cada título (valor, baixado, saldo, parcelas, próximo vencimento, vencido, ações)', async () => {
    const lista = z.array(ResumoDoTituloSchema.strict()).parse(await todosOsTitulos(a));
    const porId = new Map(lista.map((titulo) => [titulo.id, titulo]));
    const numeros = (id: string): unknown => {
      const t = porId.get(id);
      return (
        t && [
          t.valorTotal,
          t.valorBaixado,
          t.saldo,
          t.quantidadeDeParcelas,
          t.parcelasLiquidadas,
          t.proximoVencimento,
          t.vencido,
          t.acoesPermitidas,
        ]
      );
    };
    expect(numeros(base.t.T1)).toEqual([
      '1000.00',
      '0.00',
      '1000.00',
      1,
      0,
      '2027-03-05',
      true,
      // S4.8: sem o módulo fiscal, anexar entra e registrar_nota_fiscal não.
      ['editar', 'cancelar', 'anexar'],
    ]);
    expect(numeros(base.t.T2)).toEqual(['100.00', '10.00', '90.00', 3, 0, '2027-03-09', true, ['anexar']]);
    expect(numeros(base.t.T3)).toEqual(['500.00', '500.00', '0.00', 1, 1, null, false, ['anexar']]);
    expect(numeros(base.t.T5)).toEqual([
      '0.01',
      '0.00',
      '0.01',
      1,
      0,
      '2027-03-09',
      true,
      // S4.8: sem o módulo fiscal, anexar entra e registrar_nota_fiscal não.
      ['editar', 'cancelar', 'anexar'],
    ]);
    expect(numeros(base.t.T6)).toEqual([
      '1500.00',
      '250.00',
      '1250.00',
      2,
      0,
      '2027-03-01',
      true,
      ['anexar'],
    ]);
  });

  it('demais campos do resumo do T2 (pessoa, competência, documento, status, versão)', async () => {
    const [t2] = await todosOsTitulos(a, { busca: 'Energia' });
    expect(t2).toMatchObject({
      id: base.t.T2,
      tipo: 'pagar',
      status: 'aberto',
      pessoa: { id: base.e.pessoaId, nome: 'Pessoa' },
      descricao: 'Energia elétrica',
      documentoNumero: 'NF_123',
      competencia: '2027-02',
    });
  });

  it('D53 b: situacao=cancelado → só T4 {200.00, 0.00, 0.00}, próximo vencimento null, vencido false, 1 parcela', async () => {
    const lista = await todosOsTitulos(a, { situacao: 'cancelado' });
    expect(lista.map((titulo) => titulo.id)).toEqual([base.t.T4]);
    expect(lista[0]).toMatchObject({
      status: 'cancelado',
      valorTotal: '200.00',
      valorBaixado: '0.00',
      saldo: '0.00',
      proximoVencimento: null,
      vencido: false,
      quantidadeDeParcelas: 1,
      parcelasLiquidadas: 0,
      acoesPermitidas: [],
    });
  });

  it.each<[string, Consulta, readonly Chave[]]>([
    ['tipo=receber', { tipo: 'receber' }, ['T6', 'T5']],
    ['tipo=pagar', { tipo: 'pagar' }, ['T3', 'T2', 'T1']],
    ['situacao=liquidado', { situacao: 'liquidado' }, ['T3']],
    ['situacao=aberto', { situacao: 'aberto' }, ['T6', 'T5', 'T2', 'T1']],
    ['situacao=todos', { situacao: 'todos' }, ['T6', 'T5', 'T4', 'T3', 'T2', 'T1']],
    ['D53 c: vencidos=true', { vencidos: 'true' }, ['T6', 'T5', 'T2', 'T1']],
    ['D53 c: vencidos=false (inclui liquidado)', { vencidos: 'false' }, ['T3']],
    ['D53 c: vencidos=false&situacao=todos', { vencidos: 'false', situacao: 'todos' }, ['T4', 'T3']],
    [
      'D53 d: vencimento 10/03 (alguma parcela)',
      { vencimentoDe: '2027-03-10', vencimentoAte: '2027-03-10' },
      ['T2'],
    ],
    ['D53 d: vencimento a partir de 01/04', { vencimentoDe: '2027-04-01' }, ['T6']],
    ['D53 d: vencimento até 01/03', { vencimentoAte: '2027-03-01' }, ['T6', 'T3']],
    [
      'D53 d: cancelado + período 01/03 (parcela cancelada conta no título cancelado)',
      { situacao: 'cancelado', vencimentoDe: '2027-03-01', vencimentoAte: '2027-03-01' },
      ['T4'],
    ],
    ['D53 e: competência fev/2027', { competenciaDe: '2027-02', competenciaAte: '2027-02' }, ['T2']],
    ['D53 e: competência até fev/2027', { competenciaAte: '2027-02' }, ['T2', 'T1']],
    ['D53 e: competência a partir de mar/2027', { competenciaDe: '2027-03' }, ['T6', 'T5', 'T3']],
    ['D53 g: busca na descrição (case-insensitive)', { busca: 'ALUGUEL' }, ['T3', 'T1']],
    ['D53 g: busca literal 50% (não casa 500)', { busca: '50%' }, ['T1']],
    ['D53 g: busca literal _1 (não casa X1 nem espaço+1)', { busca: '_1' }, ['T2']],
    ['D53 g: busca no documento', { busca: 'nfx' }, ['T5']],
    ['D53 g: busca no nome da pessoa', { busca: 'beta' }, ['T6', 'T5']],
    ['D53 g: busca no nome fantasia', { busca: 'PADARIA sol' }, ['T6', 'T5']],
    ['D53 g: busca sem resultado', { busca: 'inexistente' }, []],
    [
      'combinados com E: pagar + vencidos + competência a partir de fev',
      { tipo: 'pagar', vencidos: 'true', competenciaDe: '2027-02' },
      ['T2'],
    ],
    ['combinados com E: busca aluguel + vencidos=false', { busca: 'aluguel', vencidos: 'false' }, ['T3']],
    [
      'combinados com E: receber + vencimento 09/03',
      { tipo: 'receber', vencimentoDe: '2027-03-09', vencimentoAte: '2027-03-09' },
      ['T5'],
    ],
  ])('filtro %s', async (_caso, consulta, esperados) => {
    const ids = (await todosOsTitulos(a, consulta)).map((titulo) => titulo.id);
    expect(ids).toEqual(esperados.map((chave) => base.t[chave]));
  });

  it('D53 a: pessoaId do cliente → T6, T5; do fornecedor → T3, T2, T1', async () => {
    const ids = async (pessoaId: string): Promise<string[]> =>
      (await todosOsTitulos(a, { pessoaId })).map((titulo) => titulo.id);
    expect(await ids(base.clienteId)).toEqual([base.t.T6, base.t.T5]);
    expect(await ids(base.e.pessoaId)).toEqual([base.t.T3, base.t.T2, base.t.T1]);
  });

  it('D53 f: categoria e centro pela linha do rateio (id exato), isolados e combinados', async () => {
    const ids = async (consulta: Consulta): Promise<string[]> =>
      (await todosOsTitulos(a, consulta)).map((titulo) => titulo.id);
    expect(await ids({ categoriaId: base.e.categoriaId })).toEqual([base.t.T2, base.t.T1]);
    expect(await ids({ categoriaId: base.categoriaB })).toEqual([base.t.T2]);
    expect(await ids({ centroDeCustoId: base.centroId })).toEqual([base.t.T1]);
    expect(await ids({ categoriaId: base.categoriaB, centroDeCustoId: base.centroId })).toEqual([]);
    expect(await ids({ categoriaId: base.e.categoriaId, centroDeCustoId: base.centroId })).toEqual([
      base.t.T1,
    ]);
  });

  it('isolamento: o título da empresa B (igual ao T1) não aparece em A, nem pela busca nem por todos', async () => {
    const todosDeA = await todosOsTitulos(a, { situacao: 'todos' });
    expect(todosDeA.map((titulo) => titulo.id)).not.toContain(base.tDeB);
    expect((await todosOsTitulos(a, { busca: '50%' })).map((titulo) => titulo.id)).toEqual([base.t.T1]);
    const deB = await todosOsTitulos({ e: base.b, agora: HOJE_DA_BASE }, { situacao: 'todos' });
    expect(deB.map((titulo) => titulo.id)).toEqual([base.tDeB]);
  });

  it('D53 k: GET /:id de outra empresa pelo service → 404 nao_encontrado', async () => {
    await expect(consultaEm(HOJE_DA_BASE).obter(base.b.ator, base.t.T1)).rejects.toMatchObject({
      codigo: 'nao_encontrado',
    });
  });
});

describe('Próximo vencimento e vencido (D53 c)', () => {
  it('1ª liquidada em 01/03 + 2ª aberta em 20/03 → próximo 2027-03-20, vencido false', async () => {
    const e = await empresaDeConsulta();
    const { id } = await gravarTitulo(e, {
      parcelas: [
        { valor: '100.00', vencimento: '2027-03-01', baixado: '100.00' },
        { valor: '100.00', vencimento: '2027-03-20' },
      ],
    });
    const [resumo] = await todosOsTitulos({ e, agora: HOJE_DA_BASE });
    expect(resumo).toMatchObject({
      id,
      valorTotal: '200.00',
      valorBaixado: '100.00',
      saldo: '100.00',
      quantidadeDeParcelas: 2,
      parcelasLiquidadas: 1,
      proximoVencimento: '2027-03-20',
      vencido: false,
    });
  });

  it('parecer L1: aguardando_aprovacao e rejeitado vencidos entram em vencidos=true', async () => {
    const e = await empresaDeConsulta();
    const parcelas = [{ valor: '10.00', vencimento: '2027-03-01' }];
    const aguardando = await gravarTitulo(e, { status: 'aguardando_aprovacao', parcelas });
    const rejeitado = await gravarTitulo(e, { status: 'rejeitado', parcelas });
    const ids = (await todosOsTitulos({ e, agora: HOJE_DA_BASE }, { vencidos: 'true' })).map((t) => t.id);
    expect(ids.sort()).toEqual([aguardando.id, rejeitado.id].sort());
    expect((await totaisEm({ e, agora: HOJE_DA_BASE })).pagar.saldoVencido).toBe('20.00');
  });
});

/** 120 UUIDv7 com o mesmo milissegundo (só a parte aleatória difere). */
function idsNoMesmoMilissegundo(quantos: number): string[] {
  const ms = Date.now();
  return Array.from({ length: quantos }, () => novoUuidV7(ms));
}

describe('Cursor estável da lista (D53 a)', () => {
  it('120 títulos no mesmo milissegundo, limite 7: sem repetir nem pular, em id decrescente', async () => {
    const e = await empresaDeConsulta();
    const ids = idsNoMesmoMilissegundo(120);
    for (const id of ids) {
      await gravarTitulo(e, { id, parcelas: [{ valor: '1.00', vencimento: '2027-03-20' }] });
    }
    const servico = consultaEm(HOJE_DA_BASE);
    const vistos: string[] = [];
    let cursor: string | null = null;
    let paginas = 0;
    do {
      const consulta: Consulta = cursor === null ? { limite: '7' } : { limite: '7', cursor };
      const pagina = await servico.listar(e.ator, new ListarTitulosValidator().validar(consulta));
      expect(pagina.itens.length).toBeLessThanOrEqual(7);
      vistos.push(...pagina.itens.map((titulo) => titulo.id));
      cursor = pagina.proximoCursor;
      paginas += 1;
    } while (cursor !== null);
    expect(paginas).toBe(18);
    expect(vistos).toEqual([...ids].sort().reverse());
  }, 30_000);

  it('título novo criado entre as páginas não entra nas seguintes; nada se repete nem some', async () => {
    const e = await empresaDeConsulta();
    const ids = idsEmOrdem(10);
    for (const id of ids) {
      await gravarTitulo(e, { id, parcelas: [{ valor: '1.00', vencimento: '2027-03-20' }] });
    }
    const servico = consultaEm(HOJE_DA_BASE);
    const validador = new ListarTitulosValidator();
    const primeira = await servico.listar(e.ator, validador.validar({ limite: '4' }));
    const novo = await gravarTitulo(e, { parcelas: [{ valor: '2.00', vencimento: '2027-03-20' }] });
    const resto: string[] = [];
    let cursor = primeira.proximoCursor;
    while (cursor !== null) {
      const pagina = await servico.listar(e.ator, validador.validar({ limite: '4', cursor }));
      resto.push(...pagina.itens.map((titulo) => titulo.id));
      cursor = pagina.proximoCursor;
    }
    const vistos = [...primeira.itens.map((titulo) => titulo.id), ...resto];
    expect(vistos).toEqual([...ids].reverse());
    expect(resto).not.toContain(novo.id);
  });
});

describe('Acesso e rotas da consulta (D53 k)', () => {
  it('403 sem_permissao sem titulos.ver nas quatro rotas', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const criado = tituloDe(await criar(app, ref.sessao, corpoSimples(ref)));
    const membro = await criarMembro(ref.empresa, { papel: 'leitura', negadas: ['titulos.ver'] });
    const sessao = await entrar(app, membro.email);
    for (const url of ['/titulos', '/titulos/totais', `/titulos/${criado.id}`, '/parcelas']) {
      const resposta = await ler(app, sessao, url);
      expect([url, resposta.status, erroDe(resposta).codigo]).toEqual([url, 403, 'sem_permissao']);
    }
  });

  it('papel leitura (com titulos.ver) lê o mesmo DTO, só sem ações', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const criado = tituloDe(await criar(app, ref.sessao, corpoSimples(ref)));
    const membro = await criarMembro(ref.empresa, { papel: 'leitura' });
    const sessao = await entrar(app, membro.email);
    const doAdmin = ListaDeTitulos.parse((await ler(app, ref.sessao, '/titulos')).body).dados;
    const daLeitura = ListaDeTitulos.parse((await ler(app, sessao, '/titulos')).body).dados;
    expect(daLeitura.map(({ acoesPermitidas: _a, ...resto }) => resto)).toEqual(
      doAdmin.map(({ acoesPermitidas: _a, ...resto }) => resto),
    );
    expect(daLeitura[0]?.acoesPermitidas).toEqual([]);
    const detalhe = TituloResposta.parse((await ler(app, sessao, `/titulos/${criado.id}`)).body).dados;
    expect({ ...detalhe, acoesPermitidas: criado.acoesPermitidas }).toEqual(criado);
  });

  it('/titulos/totais devolve totais (não o detalhe); :id inválido → 400; :id inexistente → 404', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const totaisResposta = await ler(app, ref.sessao, '/titulos/totais');
    expect(Totais.parse(totaisResposta.body).dados.pagar).toEqual(ZERADO);
    const invalido = await ler(app, ref.sessao, '/titulos/nao-e-uuid');
    expect([invalido.status, erroDe(invalido).codigo]).toEqual([400, 'validacao']);
    const inexistente = await ler(app, ref.sessao, `/titulos/${novoUuidV7()}`);
    expect([inexistente.status, erroDe(inexistente).codigo]).toEqual([404, 'nao_encontrado']);
    const desconhecido = await ler(app, ref.sessao, '/titulos/totais?limite=10');
    expect([desconhecido.status, erroDe(desconhecido).codigo]).toEqual([400, 'validacao']);
  });

  it('isolamento pela rota: B não vê o título de A em /titulos, /titulos/totais e /parcelas (e vice-versa)', async () => {
    const app = novaApp();
    const refA = await referencias(app);
    const refB = await referencias(app);
    const deA = tituloDe(await criar(app, refA.sessao, corpoSimples(refA)));
    const visao = async (sessao: SessaoWeb): Promise<[string[], string[], unknown]> => [
      ListaDeTitulos.parse((await ler(app, sessao, '/titulos?situacao=todos')).body).dados.map((t) => t.id),
      ListaDeParcelas.parse((await ler(app, sessao, '/parcelas?situacao=todas')).body).dados.map(
        (p) => p.titulo.id,
      ),
      Totais.parse((await ler(app, sessao, '/titulos/totais?situacao=todos')).body).dados,
    ];

    expect(await visao(refB.sessao)).toEqual([[], [], { pagar: ZERADO, receber: ZERADO }]);

    const deB = tituloDe(await criar(app, refB.sessao, corpoSimples(refB)));
    const umDe1500 = {
      quantidade: 1,
      valorTotal: '1500.00',
      valorBaixado: '0.00',
      saldo: '1500.00',
      saldoVencido: '0.00',
    };
    expect(await visao(refA.sessao)).toEqual([[deA.id], [deA.id], { pagar: umDe1500, receber: ZERADO }]);
    expect(await visao(refB.sessao)).toEqual([[deB.id], [deB.id], { pagar: umDe1500, receber: ZERADO }]);
    expect((await ler(app, refB.sessao, `/titulos/${deA.id}`)).status).toBe(404);
    expect((await ler(app, refA.sessao, `/titulos/${deB.id}`)).status).toBe(404);
  });

  it('empresa sem nenhum título: /titulos/totais com quantidade 0 nos dois tipos', async () => {
    const app = novaApp();
    const ref = await referencias(app);
    const dados = Totais.parse((await ler(app, ref.sessao, '/titulos/totais?situacao=todos')).body).dados;
    expect(dados).toEqual({ pagar: ZERADO, receber: ZERADO });
  });
});
