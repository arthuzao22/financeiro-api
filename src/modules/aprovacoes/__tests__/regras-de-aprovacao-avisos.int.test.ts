// S5.3 · avisos da regra que ninguém consegue cumprir hoje (D61 g; RN-08) e o que o DTO mostra das
// pessoas. O aviso nunca impede salvar: `criarOk` e `alterarOk` conferem 201 e 200.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, suspenderVinculo } from '../../auth/__tests__/cenario-de-auth.js';
import type { OpcoesDoMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import {
  alterarOk,
  type Cena,
  cenaDeRegras,
  criarOk,
  dePapel,
  dePessoas,
  ler,
  listar,
  obter,
  pessoa,
} from './apoio-de-regras.js';

let cena: Cena;

beforeEach(async () => {
  cena = await cenaDeRegras();
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const faltaNo = (nivel: number): object[] => [{ codigo: 'nivel_sem_aprovadores_suficientes', nivel }];

describe('Pessoa nomeada: conta quem pode aprovar hoje (D61 g)', () => {
  it.each<[string, OpcoesDoMembro]>([
    ['aprovador ativo', {}],
    ['administrador', { papel: 'admin_empresa' }],
    ['financeiro com titulos.aprovar extra', { papel: 'financeiro', extras: ['titulos.aprovar'] }],
  ])('%s → sem aviso', async (_caso, opcoes) => {
    const regra = await criarOk(cena, { niveis: [dePessoas([await pessoa(cena, opcoes)])] });

    expect(regra.avisos).toEqual([]);
  });

  it.each<[string, OpcoesDoMembro]>([
    ['vínculo suspenso', { status: 'suspenso' }],
    ['convidado', { status: 'convidado' }],
    ['conta desativada', { ativo: false }],
    ['financeiro, sem a permissão', { papel: 'financeiro' }],
    ['aprovador com titulos.aprovar negada', { negadas: ['titulos.aprovar'] }],
  ])('%s → salva com aviso no nível 1', async (_caso, opcoes) => {
    const regra = await criarOk(cena, { niveis: [dePessoas([await pessoa(cena, opcoes)])] });

    expect(regra.avisos).toEqual(faltaNo(1));
  });
});

describe('Nível por papel e soma dos níveis (RN-08)', () => {
  it('papel sem ninguém avisa; quando entra uma pessoa apta, o aviso some na leitura', async () => {
    const regra = await criarOk(cena, { niveis: [dePapel('admin_empresa'), dePapel('aprovador')] });
    expect(regra.avisos).toEqual(faltaNo(2));

    await pessoa(cena);

    expect((await obter(cena, regra.id)).avisos).toEqual([]);
    expect((await listar(cena))[0]?.avisos).toEqual([]);
  });

  it('papel sem titulos.aprovar só conta quem tem a permissão extra', async () => {
    await pessoa(cena, { papel: 'operador' });
    const regra = await criarOk(cena, { niveis: [dePapel('operador')] });
    expect(regra.avisos).toEqual(faltaNo(1));

    await pessoa(cena, { papel: 'operador', extras: ['titulos.aprovar'] });

    expect((await obter(cena, regra.id)).avisos).toEqual([]);
  });

  it('a mesma pessoa em dois níveis → avisa no segundo; com outra pessoa no primeiro, não', async () => {
    const [a, b] = [await pessoa(cena), await pessoa(cena)];

    const regra = await criarOk(cena, { niveis: [dePessoas([a]), dePessoas([a])] });
    const depois = await alterarOk(cena, regra, { niveis: [dePessoas([a, b]), dePessoas([a])] });

    expect(regra.avisos).toEqual(faltaNo(2));
    expect(depois.avisos).toEqual([]);
  });

  it('duas pessoas para três níveis → avisa no terceiro; mínimo 2 com uma apta → no primeiro', async () => {
    const [a, b] = [await pessoa(cena), await pessoa(cena)];
    const suspenso = await pessoa(cena, { status: 'suspenso' });

    const tres = await criarOk(cena, { niveis: [dePessoas([a]), dePessoas([a, b]), dePessoas([b])] });
    const dois = await criarOk(cena, { niveis: [dePessoas([a, suspenso], 2)] });

    expect(tres.avisos).toEqual(faltaNo(3));
    expect(dois.avisos).toEqual(faltaNo(1));
  });

  it('suspender o aprovador depois → o aviso aparece no GET e na lista, sem mudar a versão', async () => {
    const a = await pessoa(cena);
    const regra = await criarOk(cena, { niveis: [dePessoas([a])] });
    expect(regra.avisos).toEqual([]);

    await suspenderVinculo(cena.empresa, a);

    expect(await obter(cena, regra.id)).toEqual({ ...regra, avisos: faltaNo(1) });
    expect(await listar(cena)).toEqual([{ ...regra, avisos: faltaNo(1) }]);
  });

  it('editar regra com aviso, ou desativá-la, é aceito', async () => {
    const regra = await criarOk(cena, { niveis: [dePapel('aprovador')] });

    const depois = await alterarOk(cena, regra, { nome: 'Ainda com aviso', ativo: false });

    expect(depois.avisos).toEqual(faltaNo(1));
  });

  it('gente apta de outra empresa não conta', async () => {
    await pessoa(await cenaDeRegras());

    expect((await criarOk(cena, { niveis: [dePapel('aprovador')] })).avisos).toEqual(faltaNo(1));
  });
});

/** Todas as chaves do JSON, em qualquer profundidade. */
function chavesDe(valor: unknown): string[] {
  if (Array.isArray(valor)) return valor.flatMap(chavesDe);
  if (typeof valor !== 'object' || valor === null) return [];
  return Object.entries(valor).flatMap(([chave, dentro]) => [chave, ...chavesDe(dentro)]);
}

const CHAVES_DO_DTO = [
  ...['id', 'nome', 'prioridade', 'ativo', 'tipoTitulo', 'valorMinimo', 'valorMaximo', 'categorias'],
  ...['centrosDeCusto', 'niveis', 'avisos', 'versao', 'acoesPermitidas'],
  ...['ordem', 'aprovacoesMinimas', 'papel', 'usuarios', 'codigo', 'nivel'],
];

describe('O DTO não traz e-mail nem outro dado da pessoa', () => {
  it('de pessoa só id e nome, em profundidade, no POST, PATCH, GET e lista; convidado com nome null', async () => {
    const ativa = await pessoa(cena);
    const convidada = await pessoa(cena, { status: 'convidado' });
    const criada = await criarOk(cena, { niveis: [dePessoas([ativa, convidada], 2)] });
    const alterada = await alterarOk(cena, criada, { nome: 'Outra' });

    const corpos: unknown[] = [(await ler(cena)).body, (await ler(cena, `/${criada.id}`)).body];

    // criarOk e alterarOk já conferem POST e PATCH iguais ao GET, campo a campo.
    expect(new Set(corpos.flatMap(chavesDe))).toEqual(new Set(['dados', ...CHAVES_DO_DTO]));
    expect(JSON.stringify([criada, alterada, corpos])).not.toContain('@');
    const usuarios = new Map(alterada.niveis[0]?.usuarios.map((u) => [u.id, u.nome] as const));
    expect(usuarios.get(ativa)).toBe('Usuário Teste');
    expect(usuarios.get(convidada)).toBeNull();
  });
});
