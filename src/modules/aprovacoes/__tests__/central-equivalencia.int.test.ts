// S5.5c (QA) · Quem pode decidir está escrito duas vezes: nos guards do motor e no SQL da central. Aqui
// as duas são comparadas entre si e com o que a rota de aprovar responde de verdade (200 ou 403), em toda
// combinação de criador, editores, nível por papel ou por pessoa, e quem já decidiu (RN-08, D60, D64 n).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ultimaSolicitacao } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { aprovarNa, ok } from './apoio-de-decisoes.js';
import {
  editadoPor,
  type Elenco,
  montar,
  montarElenco,
  type Nome,
  percorrer,
  quemDecide,
  type Regra,
} from './apoio-de-equivalencia.js';

let elenco: Elenco;

beforeAll(async () => {
  elenco = await montarElenco();
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** App nova, com os limites de escrita zerados, e as mesmas sessões. */
const comLimiteZerado = (): Elenco => ({ ...elenco, app: novaApp() });

describe('Central = motor = rota de aprovar (RN-08)', () => {
  // Quem pode decidir em cada passo; quem aprova é sempre o primeiro da lista.
  it.each<readonly [Regra, Nome, readonly Nome[], readonly string[]]>([
    ['pessoas', 'caio', [], ['ana+bia', 'bia', 'eva']],
    ['pessoas', 'caio', ['bia'], ['ana', 'ninguém']],
    ['pessoas', 'caio', ['bia', 'eva'], ['ana', 'ninguém']],
    ['pessoas', 'ana', [], ['caio+bia', 'bia', 'eva']],
    ['pessoas', 'ana', ['bia'], ['caio', 'ninguém']],
    ['pessoas', 'ana', ['eva'], ['caio+bia', 'bia', 'ninguém']],
    ['misturada', 'caio', [], ['ana+bia', 'fabio']],
    ['misturada', 'caio', ['bia'], ['ana', 'fabio']],
    ['misturada', 'caio', ['fabio'], ['ana+bia', 'ninguém']],
    ['misturada', 'ana', [], ['bia', 'fabio']],
    ['misturada', 'ana', ['bia'], ['ninguém']],
    ['misturada', 'bia', [], ['ana', 'fabio']],
    ['papeis', 'caio', [], ['eva', 'fabio', 'ana+bia', 'bia']],
    ['papeis', 'caio', ['bia'], ['eva', 'fabio', 'ana', 'ninguém']],
    ['papeis', 'caio', ['bia', 'eva'], ['ninguém']],
    ['papeis', 'ana', [], ['caio+eva', 'fabio', 'bia', 'ninguém']],
    ['papeis', 'ana', ['bia'], ['caio+eva', 'fabio', 'ninguém']],
    ['papeis', 'ana', ['bia', 'eva'], ['caio', 'fabio', 'ninguém']],
  ])('regra por %s, criador %s, editores %j → %j', async (...caso) => {
    const [regra, criador, editores, passos] = caso;
    expect(await percorrer(comLimiteZerado(), { regra, criador, editores })).toEqual(passos);
  });

  it('quem aprovou decide de novo na solicitação que a edição de outro abriu (D60 c)', async () => {
    const c = comLimiteZerado();
    const antes = await montar(c, { regra: 'pessoas', criador: 'caio', editores: [] }, ['ana']);
    expect(await quemDecide(c, antes)).toEqual(['bia']);

    const t = await editadoPor(c, antes.t, 'eva');
    const depois = { t, id: (await ultimaSolicitacao(t.id))?.id ?? '' };

    expect(depois.id).not.toBe(antes.id);
    expect(await quemDecide(c, depois)).toEqual(['ana', 'bia']);
    await ok(aprovarNa(c, 1, { id: depois.id, por: c.gente.ana }));
  });
});
