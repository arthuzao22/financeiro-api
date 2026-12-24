// S6.4d3 (QA) · o e-mail diário com pedidos de excesso de multa e juros (D66 b, D74, D76): só títulos, só pedidos
// e os dois, contando o que cada pessoa pode decidir, como na central. O enviador guarda: nada sai de verdade.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  banco,
  encerrarAssinatura,
  encerrarTudo,
  novaApp,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import type { PendentesPorAssunto } from '../repositories/central-de-aprovacoes.repository.js';
import { abertasEm, central } from './apoio-da-central.js';
import { aprovar, novaPessoa, ok, type Pessoa } from './apoio-de-decisoes.js';
import { nuncaAprovado, pedirExcesso, regraDoExcesso, valorNovo } from './apoio-de-excesso.js';
import { bancada, contagemDo, emailDe, pedidoPara, pedidosDoJob, WEB_ORIGEM } from './apoio-de-lembretes.js';
import { type Elenco, elenco, type Nome, pendenteDe } from './apoio-do-elenco.js';

/** O job passa por todas as empresas do banco de teste. */
vi.setConfig({ testTimeout: 60_000 });

/** Um app no arquivo todo. */
const app = novaApp();
afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Excesso de um título novo de Caio, pedido por `por`, com um nível de uma aprovação para cada grupo. */
async function excesso(e: Elenco, niveis: readonly (readonly Nome[])[], por: Nome): Promise<string> {
  const doRetrato = niveis.map((quem, i) =>
    porPessoas(
      i + 1,
      1,
      quem.map((nome) => e[nome].usuarioId),
    ),
  );
  const regra = await regraDoExcesso(e.m, ...doRetrato);
  return pedirExcesso(e.m, await nuncaAprovado(e.m), { regra, por: [e[por]] });
}

async function comNome({ empresa }: Elenco, nomeFantasia: string): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.organizacao.updateMany({ where: { id: empresa }, data: { nomeFantasia } }),
  );
}

/** Quantos de cada assunto GET /aprovacoes mostra. */
async function naCentral(e: Elenco, por: Pessoa): Promise<PendentesPorAssunto> {
  const { dados } = await central(e.m, por, '?limite=200');
  const doExcesso = dados.filter(({ motivo }) => motivo === 'excesso_na_baixa').length;
  return { titulo: dados.length - doExcesso, excesso: doExcesso };
}

const ASSUNTOS = {
  ana: '1 título e 2 pedidos de excesso de multa e juros aguardam',
  bia: '2 títulos e 1 pedido de excesso de multa e juros aguardam',
  davi: '2 títulos e 1 pedido de excesso de multa e juros aguardam',
  fabio: '2 pedidos de excesso de multa e juros aguardam',
  eva: '1 pedido de excesso de multa e juros aguarda',
  nova: '2 títulos aguardam',
} as const;
const QUEM = ['ana', 'bia', 'davi', 'fabio', 'eva', 'nova'] as const;

describe('Uma empresa com títulos e pedidos', () => {
  let e: Elenco;
  let gente: Readonly<Record<(typeof QUEM)[number], Pessoa>>;

  /** Dois títulos (Ana já aprovou um, de duas aprovações), três pedidos pendentes e um já decidido. */
  beforeAll(async () => {
    e = await elenco([['aprovador', 2]], { app });
    await comNome(e, 'Padaria Sol');
    gente = { ...e, nova: await novaPessoa(e.m) };
    const [antigo, jaVisto] = [await pendenteDe(e, valorNovo(9000)), await pendenteDe(e, valorNovo(9000))];
    await ok(aprovar(e.m, jaVisto.id, e.ana));
    const deBia = await excesso(e, [['caio', 'ana', 'bia', 'davi', 'fabio']], 'bia');
    await excesso(e, [['caio', 'ana', 'bia', 'davi', 'fabio']], 'davi');
    await ok(aprovar(e.m, await excesso(e, [['ana', 'davi'], ['eva']], 'bia'), e.ana));
    await ok(aprovar(e.m, await excesso(e, [['ana', 'bia', 'eva', 'fabio']], 'davi'), e.fabio));
    await abertasEm([
      [antigo.id, '2026-12-15T12:00:00Z'],
      [deBia, '2026-12-10T12:00:00Z'],
    ]);
  });

  it('cada pessoa: o assunto por extenso, os números da central e só quem tem o que decidir', async () => {
    const b = bancada();
    const pedidos = await pedidosDoJob(b, e.empresa);
    expect(pedidos).toEqual(QUEM.map((nome) => gente[nome].usuarioId).sort());
    for (const nome of QUEM) {
      const emails = await b.enviar(pedidoPara(e.empresa, gente[nome]));
      expect(emails[0]?.assunto).toBe(`"Padaria Sol": ${ASSUNTOS[nome]} a sua aprovação`);
      expect(contagemDo(emails), nome).toEqual(await naCentral(e, gente[nome]));
    }
    expect(await b.enviar(pedidoPara(e.empresa, e.caio))).toEqual([]);
  });

  it.each([
    ['misto, e o mais antigo é um pedido', 'ana', 'O mais antigo espera desde 10/12/2026.'],
    ['só títulos: igual ao de antes', 'nova', 'O mais antigo espera desde 15/12/2026.'],
  ] as const)('o e-mail inteiro, %s', async (_caso, nome, desde) => {
    const [email, ...outros] = await bancada().enviar(pedidoPara(e.empresa, gente[nome]));
    expect(outros).toEqual([]);
    expect(email).toEqual({
      para: await emailDe(gente[nome]),
      assunto: `"Padaria Sol": ${ASSUNTOS[nome]} a sua aprovação`,
      texto:
        `"Padaria Sol": ${ASSUNTOS[nome]} a sua aprovação no ZFlow. ${desde}\n\n` +
        `Para aprovar ou rejeitar, abra a central de aprovações:\n${WEB_ORIGEM}/aprovacoes\n\n` +
        'Se você participa de mais de uma empresa, confira se esta é a que está aberta no painel.',
    });
  });
});

describe('Empresas', () => {
  it('Ana aprova nas duas: cada e-mail conta só o da sua; e a assinatura vencida não cala o pedido', async () => {
    const [a, b] = [await elenco([[['ana']]], { app }), await elenco([['aprovador']], { app })];
    await vincular(b.empresa, a.ana.usuarioId, { papel: 'aprovador' });
    await excesso(a, [['ana']], 'bia');
    await excesso(a, [['ana']], 'davi');
    await pendenteDe(b);
    await excesso(b, [['ana', 'bia']], 'bia');
    await encerrarAssinatura(a.m.assinaturaId);

    const banca = bancada();
    expect(await pedidosDoJob(banca, a.empresa)).toEqual([a.ana.usuarioId]);
    const numeros = async (e: Elenco): Promise<PendentesPorAssunto | null> =>
      contagemDo(await banca.enviar(pedidoPara(e.empresa, a.ana)));
    expect([await numeros(a), await numeros(b)]).toEqual([
      { titulo: 0, excesso: 2 },
      { titulo: 1, excesso: 0 },
    ]);
  });

  it('o único pedido foi decidido entre o job e o envio → o e-mail não sai', async () => {
    const e = await elenco([[['ana']]], { app });
    const id = await excesso(e, [['ana', 'bia']], 'davi');
    const b = bancada();
    expect(await pedidosDoJob(b, e.empresa)).toEqual([e.ana.usuarioId, e.bia.usuarioId].sort());
    await ok(aprovar(e.m, id, e.bia));
    expect(await b.enviar(pedidoPara(e.empresa, e.ana))).toEqual([]);
  });
});
