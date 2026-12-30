// S7.9b (QA) · GET /extratos: páginas com datas empatadas em cada situação, bordas do período, cursor e filtros
// recusados, e contas sorteadas com semente fixa contra uma leitura direta do banco.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { conciliar, movimentacaoDe } from '../../../infra/db/__tests__/cenario-de-conciliacoes.js';
import { desfazendo, naSessao } from '../../../infra/db/__tests__/cenario-de-extratos.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { type Sorteio, sorteioDe } from '../../baixas/__tests__/conta-do-limite.js';
import { recusaDa } from '../../movimentacoes/__tests__/apoio-das-consultas.js';
import { desfazerConciliacao, importacaoDa } from './apoio-da-conciliacao.js';
import {
  extratoNoBanco,
  idsDoExtrato,
  paginaDoExtrato,
  paginasDoExtrato,
  pedirExtrato,
  type Resumida,
  resumida,
} from './apoio-da-listagem.js';
import { type Cena, decimal, emDezembro, noExtrato, novaCenaDeConciliacao } from './apoio-das-sugestoes.js';
import { carregar, type LinhaCrua, novaLinha, novaMovimentacao, vezes } from './carga-direta.js';

const app = novaApp();
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const SITUACOES = ['pendente', 'conciliada', 'anulada'] as const;
const DIAS = [9, 10, 11];
/** `undefined`: sem o filtro. */
const cabe = (situacao: string, pedida: string | undefined): boolean =>
  pedida === undefined ? situacao !== 'anulada' : situacao === pedida;

const maisNovaPrimeiro = (a: LinhaCrua, b: LinhaCrua): number =>
  `${a.data}${a.id}` < `${b.data}${b.id}` ? 1 : -1;

/** Cinco de cada situação. */
const linhasDoDia = (dia: number): LinhaCrua[] =>
  SITUACOES.flatMap((situacao) => vezes(5, () => novaLinha({ data: emDezembro(dia), situacao })));

describe('páginas e período', () => {
  let cena: Cena;
  let gravadas: LinhaCrua[];

  const esperadas = (pedida: string | undefined, dias = DIAS): string[] =>
    gravadas
      .filter(({ situacao, data }) => cabe(situacao, pedida) && dias.map(emDezembro).includes(data))
      .map(({ id }) => id);

  beforeAll(async () => {
    cena = await novaCenaDeConciliacao(app);
    const linhas = DIAS.flatMap(linhasDoDia);
    await carregar(cena, { linhas, movimentacoes: [novaMovimentacao({ conciliada: true })] });
    gravadas = [...linhas].sort(maisNovaPrimeiro);
  });

  it.each([undefined, ...SITUACOES])(
    'datas empatadas, situacao=%s: nem repete nem pula',
    async (situacao) => {
      const todas = esperadas(situacao);
      expect(todas).toHaveLength(situacao === undefined ? 30 : 15);
      for (const limite of [1, 4, 5, 15, 200]) {
        const paginas = await paginasDoExtrato(cena, limite, { situacao });
        expect(
          paginas.flat().map(({ id }) => id),
          String(limite),
        ).toEqual(todas);
        expect(paginas, 'cheias até a última, sem página vazia no fim').toHaveLength(
          Math.ceil(todas.length / limite),
        );
      }
    },
  );

  it.each([undefined, ...SITUACOES])('bordas do período incluídas, situacao=%s', async (situacao) => {
    const casos: readonly (readonly [object, number[]])[] = [
      [{ inicio: emDezembro(10) }, [10, 11]],
      [{ fim: emDezembro(10) }, [9, 10]],
      [{ inicio: emDezembro(10), fim: emDezembro(10) }, [10]],
      [{ inicio: emDezembro(12) }, []],
      [{ fim: emDezembro(8) }, []],
    ];
    for (const [periodo, dias] of casos) {
      const consulta = { situacao, ...periodo };
      expect(await idsDoExtrato(cena, consulta), JSON.stringify(periodo)).toEqual(esperadas(situacao, dias));
      const paginas = await paginasDoExtrato(cena, 2, consulta);
      expect(paginas.flat().map(({ id }) => id)).toEqual(esperadas(situacao, dias));
    }
  });

  it('o cursor é só uma posição: vale com outra situação', async () => {
    const { dados, meta } = await paginaDoExtrato(cena, { situacao: 'pendente', limite: 7 });
    const ultima = dados.at(-1)?.id ?? '';
    const depois = new Set(
      gravadas.slice(gravadas.findIndex(({ id }) => id === ultima) + 1).map((l) => l.id),
    );
    const conciliadas = await idsDoExtrato(cena, { situacao: 'conciliada', cursor: meta.proximoCursor });
    expect(conciliadas).toEqual(esperadas('conciliada').filter((id) => depois.has(id)));
  });

  it('400: cursor_invalido no estragado; validacao no filtro errado, a mais ou repetido', async () => {
    const id = '0190a000-0000-7000-8000-000000000000';
    const posicoes = [{ data: '2026-12-10' }, { data: '2026-02-30', id }, { data: '2026-12-10', id, a: 1 }];
    const ruins = posicoes.map((posicao) => Buffer.from(JSON.stringify(posicao)).toString('base64url'));
    for (const cursor of ['lixo', ...ruins]) {
      expect(recusaDa(await pedirExtrato(cena, { cursor })), cursor).toBe('400 cursor_invalido');
    }
    for (const consulta of [
      { importacaoId: id },
      { organizacaoId: cena.empresa },
      { situacao: ['pendente', 'conciliada'] },
      { situacao: 'desfeita' },
      { inicio: emDezembro(11), fim: emDezembro(10) },
      { contaId: undefined },
      { limite: 201 },
    ]) {
      const recusa = recusaDa(await pedirExtrato(cena, consulta));
      expect(recusa, JSON.stringify(consulta)).toBe('400 validacao');
    }
  });
});

interface Nova {
  readonly id: string;
  readonly centavos: bigint;
}

/** Uma importação com várias linhas, muitas no mesmo dia. */
async function importarSorteadas(cena: Cena, s: Sorteio): Promise<Nova[]> {
  const novas = vezes(s.entre(6, 12), () => ({
    centavos: BigInt(s.entre(1, 90_000) * s.um([1, -1])),
    dia: s.entre(9, 12),
  }));
  const ids = await noExtrato(cena, novas);
  return novas.map(({ centavos }, i) => ({ id: ids[i] ?? '', centavos }));
}

/** Uma a três linhas, com uma movimentação para cada; às vezes desfaz, às vezes desfaz e concilia de novo. */
async function conciliarSorteadas(cena: Cena, s: Sorteio, grupo: readonly Nova[]): Promise<void> {
  const movimentacoes: string[] = [];
  for (const { centavos } of grupo) movimentacoes.push(await movimentacaoDe(cena, decimal(centavos)));
  const lados = { linhas: grupo.map(({ id }) => id), movimentacoes };
  const id = await conciliar(cena, lados);
  if (s.chance(50)) await desfazerConciliacao(cena, id);
  else return;
  if (s.chance(50)) await conciliar(cena, lados);
}

async function sortear(cena: Cena, s: Sorteio): Promise<void> {
  for (const linhas of [await importarSorteadas(cena, s), await importarSorteadas(cena, s)]) {
    const livres = s.embaralhar(linhas).slice(0, s.entre(3, linhas.length));
    while (livres.length > 0) await conciliarSorteadas(cena, s, livres.splice(0, s.entre(1, 3)));
  }
  // Uma terceira: passa por uma conciliação e tem a importação desfeita.
  const [primeira = { id: '', centavos: 1n }] = await importarSorteadas(cena, s);
  const mov = await movimentacaoDe(cena, decimal(primeira.centavos));
  const id = await conciliar(cena, { linhas: [primeira.id], movimentacoes: [mov] });
  await desfazerConciliacao(cena, id);
  await naSessao(cena, desfazendo(cena, (await importacaoDa(primeira.id)).id));
}

describe('sorteado', () => {
  it.each([791, 792, 793, 794, 795])('semente %i: cada situação bate com o banco', async (semente) => {
    const s = sorteioDe(semente);
    const cena = await novaCenaDeConciliacao(app);
    await sortear(cena, s);
    const banco = await extratoNoBanco(cena.contaId);
    const lida = async (situacao?: string): Promise<Resumida[]> =>
      (await paginasDoExtrato(cena, s.entre(1, 9), { situacao })).flat().map(resumida);

    const porSituacao: Record<string, Resumida[]> = {};
    for (const situacao of SITUACOES) {
      const linhas = await lida(situacao);
      expect(linhas, situacao).toEqual(banco.filter(([, qual]) => qual === situacao));
      expect(linhas.length, `${situacao}: o sorteio tem de trazer alguma`).toBeGreaterThan(0);
      porSituacao[situacao] = linhas;
    }
    const semFiltro = await lida();
    expect(semFiltro).toEqual(banco.filter(([, qual]) => qual !== 'anulada'));
    const juntas = [...(porSituacao.pendente ?? []), ...(porSituacao.conciliada ?? [])].map(([id]) => id);
    expect(new Set(juntas).size, 'sem interseção').toBe(juntas.length);
    expect([...juntas].sort()).toEqual(semFiltro.map(([id]) => id).sort());
    const { rows } = await dono.query<{ desfeitas: number }>(
      `select count(*)::int as desfeitas from conciliacoes where conta_id = $1 and status = 'desfeita'`,
      [cena.contaId],
    );
    expect(rows[0]?.desfeitas).toBeGreaterThan(0);
  });
});
