// S5.3 · recusas de /aprovacoes/regras (D61 c): 400 de formato e tetos, 422 de cada motivo alcançável
// pela rota e das referências, no POST e no PATCH; e os maiores valores aceitos, que não podem dar 500.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  encerrarPools,
  inserirAnalitica,
  inserirCategoria,
  inserirCentro,
} from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, erroSemRequestId } from '../../auth/__tests__/cenario-de-auth.js';
import {
  alterar,
  alterarOk,
  auditoriasDa,
  type Cena,
  cenaDeRegras,
  corpoDaRegra,
  criarOk,
  dePapel,
  dePessoas,
  FANTASMA,
  gravadoNa,
  pessoa,
  postar,
  recusada,
  type Regra,
} from './apoio-de-regras.js';

let cena: Cena;
/** Faixa 100,00 a 200,00, para o PATCH parcial bater no que está gravado. */
let regra: Regra;

beforeEach(async () => {
  cena = await cenaDeRegras();
  regra = await criarOk(cena, { valorMinimo: '100.00', valorMaximo: '200.00' });
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const criar = (extra: object) => async (): Promise<Response> => postar(cena, { corpo: corpoDaRegra(extra) });
const mudar = (campos: object) => async (): Promise<Response> =>
  alterar(cena, { id: regra.id, corpo: { versao: regra.versao, ...campos } });

const muitos = (quantos: number): string[] =>
  Array.from({ length: quantos }, (_, i) => `019b0000-0000-7000-8000-${String(i).padStart(12, '0')}`);

const niveisIguais = (quantos: number, nivel: object): object[] => Array<object>(quantos).fill(nivel);

const NIVEL = dePapel('admin_empresa');
const FORMATO = { status: 400, codigo: 'validacao' };

describe('400 validacao, igual no POST e no PATCH', () => {
  it.each<[string, object]>([
    ['campo desconhecido', { status: 'ativo' }],
    ['organizacaoId no corpo', { organizacaoId: FANTASMA }],
    ['ordem no nível', { niveis: [{ ...NIVEL, ordem: 1 }] }],
    ['tipoTitulo receber', { tipoTitulo: 'receber' }],
    ['valorMaximo zero', { valorMaximo: '0.00' }],
    ['valorMaximo negativo', { valorMaximo: '-1.00' }],
    ['valorMinimo negativo', { valorMinimo: '-0.01' }],
    ['valor como número', { valorMinimo: 100 }],
    ['valor com 3 casas', { valorMaximo: '1.001' }],
    ['valor acima de numeric(15,2)', { valorMaximo: '10000000000000.00' }],
    ['prioridade fracionada', { prioridade: 1.5 }],
    ['prioridade acima do teto', { prioridade: 1_000_001 }],
    ['nome com 101 caracteres', { nome: 'n'.repeat(101) }],
    ['nome com NUL', { nome: 'a\u0000b' }],
    ['11 níveis', { niveis: niveisIguais(11, NIVEL) }],
    ['mínimo de 51 aprovações', { niveis: [dePapel('aprovador', 51)] }],
    ['51 pessoas no nível', { niveis: [dePessoas(muitos(51))] }],
    ['101 categorias', { categoriaIds: muitos(101) }],
    ['101 centros', { centroDeCustoIds: muitos(101) }],
    ['papel do grupo', { niveis: [dePapel('gestor_grupo')] }],
  ])('%s', async (_caso, campos) => {
    expect(await recusada(cena, criar(campos))).toMatchObject(FORMATO);
    expect(await recusada(cena, mudar(campos))).toMatchObject(FORMATO);
  });

  it.each<[string, (ids: string[]) => object]>([
    ['pessoa', (ids) => ({ niveis: [dePessoas(ids)] })],
    ['categoria', (ids) => ({ categoriaIds: ids })],
    ['centro', (ids) => ({ centroDeCustoIds: ids })],
  ])('%s repetida, uma vez em maiúsculas e outra em minúsculas', async (_caso, campos) => {
    const repetido = campos([FANTASMA.toUpperCase(), FANTASMA]);
    expect(await recusada(cena, criar(repetido))).toMatchObject(FORMATO);
    expect(await recusada(cena, mudar(repetido))).toMatchObject(FORMATO);
  });

  it.each<[string, object]>([
    ['só com a versao', {}],
    ['com tipoTitulo pagar (não muda)', { tipoTitulo: 'pagar' }],
    ['com versao zero', { versao: 0, nome: 'X' }],
    ['com versao texto', { versao: '1', nome: 'X' }],
    ['com nome null', { nome: null }],
    ['com niveis null', { niveis: null }],
  ])('PATCH %s', async (_caso, campos) => {
    expect(await recusada(cena, mudar(campos))).toMatchObject(FORMATO);
  });

  it.each(['nome', 'niveis'])('POST sem %s', async (campo) => {
    expect(await recusada(cena, criar({ [campo]: undefined }))).toMatchObject(FORMATO);
  });
});

describe('D61 (c): 422 regra_de_aprovacao_invalida com o motivo', () => {
  it.each<[string, string, (alguem: string) => object]>([
    ['niveis_vazios', 'lista vazia', () => ({ niveis: [] })],
    ['minimo_invalido', 'zero', () => ({ niveis: [dePapel('aprovador', 0)] })],
    ['minimo_invalido', 'negativo', () => ({ niveis: [dePapel('aprovador', -1)] })],
    [
      'pessoas_e_papel_juntos',
      'os dois no nível',
      (alguem) => ({ niveis: [{ ...dePessoas([alguem]), papel: 'aprovador' }] }),
    ],
    ['nenhum_aprovador', 'nível só com o mínimo', () => ({ niveis: [{ aprovacoesMinimas: 1 }] })],
    ['minimo_maior_que_pessoas', '2 de 1', (alguem) => ({ niveis: [dePessoas([alguem], 2)] })],
    ['minimo_maior_que_pessoas', 'no 2º nível', (alguem) => ({ niveis: [NIVEL, dePessoas([alguem], 2)] })],
    [
      'valor_minimo_maior_que_maximo',
      'por 1 centavo',
      () => ({ valorMinimo: '10.01', valorMaximo: '10.00' }),
    ],
  ])('%s: %s', async (motivo, _caso, campos) => {
    const invalida = campos(await pessoa(cena));
    const esperado = { status: 422, codigo: 'regra_de_aprovacao_invalida', detalhes: { motivo } };

    expect(await recusada(cena, criar(invalida))).toEqual(esperado);
    expect(await recusada(cena, mudar(invalida))).toEqual(esperado);
  });

  it.each<[string, object]>([
    ['só valorMaximo, 1 centavo abaixo do mínimo gravado', { valorMaximo: '99.99' }],
    ['só valorMinimo, 1 centavo acima do máximo gravado', { valorMinimo: '200.01' }],
  ])('PATCH %s → 422', async (_caso, campos) => {
    expect(await recusada(cena, mudar(campos))).toEqual({
      status: 422,
      codigo: 'regra_de_aprovacao_invalida',
      detalhes: { motivo: 'valor_minimo_maior_que_maximo' },
    });
  });

  it('faixa de um valor só (mínimo = máximo) e mínimo zero são válidos', async () => {
    const igual = await criarOk(cena, { valorMinimo: '0.01', valorMaximo: '0.01' });
    expect(await alterarOk(cena, igual, { valorMinimo: '0' })).toMatchObject({ valorMinimo: '0.00' });
  });
});

interface CasoDeReferencia {
  readonly codigo: string;
  readonly detalhe: string;
  readonly novo: (empresa: string) => Promise<string>;
  readonly campos: (ids: string[]) => object;
}

const REFERENCIAS: readonly CasoDeReferencia[] = [
  {
    codigo: 'categoria_inexistente',
    detalhe: 'categoriaIds',
    novo: async (organizacaoId) => inserirAnalitica({ organizacaoId }),
    campos: (ids) => ({ categoriaIds: ids }),
  },
  {
    codigo: 'centro_custo_inexistente',
    detalhe: 'centroDeCustoIds',
    novo: async (organizacaoId) => inserirCentro({ organizacaoId }),
    campos: (ids) => ({ centroDeCustoIds: ids }),
  },
  {
    codigo: 'aprovador_inexistente',
    detalhe: 'usuarioIds',
    novo: async (empresa) => pessoa({ ...cena, empresa }),
    campos: (ids) => ({ niveis: [dePessoas(ids.slice(0, 1)), dePessoas(ids)] }),
  },
];

describe('422 das referências: inexistente e de outra empresa respondem igual (multiempresa)', () => {
  it.each(REFERENCIAS)('$codigo no POST e no PATCH', async ({ codigo, detalhe, novo, campos }) => {
    const alheio = await novo((await cenaDeRegras()).empresa);
    const daqui = await novo(cena.empresa);
    const antes = await gravadoNa(cena.empresa);
    /** O erro sem o id pedido (conferido à parte), para comparar os dois. */
    const erroCom = async (id: string, pedir: typeof criar): Promise<unknown> => {
      const resposta = await pedir(campos([daqui, id]))();
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(422);
      const { detalhes, ...erro } = erroSemRequestId(resposta);
      expect(detalhes).toEqual({ [detalhe]: [id] });
      return erro;
    };

    for (const pedir of [criar, mudar]) {
      const deOutra = await erroCom(alheio, pedir);
      expect(deOutra).toMatchObject({ codigo });
      expect(await erroCom(FANTASMA, pedir)).toEqual(deOutra);
    }
    expect(await gravadoNa(cena.empresa)).toEqual(antes);
  });

  it('categoria e centro inativos são aceitos', async () => {
    const organizacaoId = cena.empresa;
    const categoriaId = await inserirCategoria({ organizacaoId, ativo: false });
    const centroId = await inserirCentro({ organizacaoId, ativo: false });

    const criada = await criarOk(cena, { categoriaIds: [categoriaId], centroDeCustoIds: [centroId] });

    expect(criada.categorias.map((c) => c.id)).toEqual([categoriaId]);
    expect(criada.centrosDeCusto.map((c) => c.id)).toEqual([centroId]);
  });

  it('ids em maiúsculas são gravados em minúsculas, também na auditoria', async () => {
    const categoriaId = await inserirAnalitica({ organizacaoId: cena.empresa });
    const alguem = await pessoa(cena);

    const criada = await criarOk(cena, {
      categoriaIds: [categoriaId.toUpperCase()],
      niveis: [dePessoas([alguem.toUpperCase()])],
    });

    expect(criada.categorias[0]?.id).toBe(categoriaId);
    expect(criada.niveis[0]?.usuarios[0]?.id).toBe(alguem);
    expect(await auditoriasDa(criada.id)).toMatchObject([
      { depois: { categoriaIds: [categoriaId], niveis: [{ usuarioIds: [alguem] }] } },
    ]);
  });
});

describe('Os maiores valores aceitos, sem 500', () => {
  it('100 centros, 10 níveis, 50 pessoas com mínimo 50, prioridade e faixa no teto, nome de 100', async () => {
    const organizacaoId = cena.empresa;
    const centros: string[] = [];
    for (let i = 0; i < 100; i += 1) centros.push(await inserirCentro({ organizacaoId }));
    const pessoas: string[] = [];
    for (let i = 0; i < 50; i += 1) pessoas.push(await pessoa(cena));

    const criada = await criarOk(cena, {
      nome: 'ç'.repeat(100),
      prioridade: 1_000_000,
      valorMinimo: '9999999999999.99',
      valorMaximo: '9999999999999.99',
      centroDeCustoIds: centros,
      niveis: [dePessoas(pessoas, 50), ...niveisIguais(9, dePapel('leitura', 50))],
    });

    expect(criada.niveis).toHaveLength(10);
    expect(criada.centrosDeCusto).toHaveLength(100);
    expect(criada.niveis[0]?.usuarios).toHaveLength(50);
    expect(criada).toMatchObject({ prioridade: 1_000_000, valorMaximo: '9999999999999.99' });
  });

  it('versao além do int4 → 409 estado_alterado com a versão atual', async () => {
    expect(await recusada(cena, mudar({ versao: 2_147_483_648, nome: 'X' }))).toEqual({
      status: 409,
      codigo: 'estado_alterado',
      detalhes: { versao: 1 },
    });
  });
});
