// S6.4d1 (QA) · central (SQL), motor e rota de aprovar dão a mesma resposta para todo o elenco também no
// excesso de multa e juros (RN-08, D73, D74 d), com aprovações de título na mesma fila. Quem pediu é, em quase
// todo caso, aprovador do nível: sem a condição de solicitantes no SQL, a central o mostraria.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import {
  type Elenco,
  montar,
  montarElenco,
  type Nome,
  percorrer,
  type Regra,
} from './apoio-de-equivalencia.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Linha = readonly [Regra, Nome, readonly Nome[], readonly Nome[], readonly string[]];

/** Regra, criador, editores, quem pediu → quem decide em cada passo; aprova sempre o primeiro da lista. */
const POR_PESSOAS: readonly Linha[] = [
  ['pessoas', 'caio', [], ['ana'], ['bia', 'ninguém']],
  ['pessoas', 'caio', [], ['fabio'], ['ana+bia', 'bia', 'eva']],
  ['pessoas', 'caio', [], ['eva'], ['ana+bia', 'bia', 'ninguém']],
  ['pessoas', 'eva', [], ['ana'], ['caio+bia', 'bia', 'ninguém']],
];
const COM_PAPEL: readonly Linha[] = [
  ['misturada', 'caio', [], ['bia', 'ana'], ['ninguém']],
  ['misturada', 'caio', [], ['fabio'], ['ana+bia', 'ninguém']],
  ['misturada', 'caio', ['bia'], ['eva'], ['ana', 'fabio']],
  ['misturada', 'caio', ['bia'], ['ana'], ['ninguém']],
  ['papeis', 'ana', [], ['caio', 'bia'], ['eva', 'fabio', 'ninguém']],
  ['papeis', 'caio', [], ['caio', 'eva'], ['ninguém']],
];

// O limite de 30 decisões por minuto é por pessoa e empresa: um elenco por bloco, no mesmo app.
const app = novaApp();

describe.each([
  ['por pessoas', POR_PESSOAS],
  ['com nível por papel', COM_PAPEL],
])('Central = motor = rota de aprovar no excesso, %s', (_bloco, linhas) => {
  let c: Elenco;

  beforeAll(async () => {
    c = await montarElenco(app);
    for (const regra of ['pessoas', 'misturada', 'papeis'] as const) {
      await montar(c, { regra, criador: 'caio', editores: [] });
    }
  });

  it.each(linhas)('%s, criador %s, editores %j, pediram %j → %j', async (...linha) => {
    const [regra, criador, editores, pediram, passos] = linha;
    expect(await percorrer(c, { regra, criador, editores, pediram })).toEqual(passos);
  });
});
