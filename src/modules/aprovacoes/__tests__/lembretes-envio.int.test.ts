// S5.6e (QA) · o e-mail do resumo diário: o número é o da central, relido no envio, e o texto não traz dado do
// título nem de pessoa (D66 b, c; D64 e). A fumaça fica em lembretes.int.test.ts.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { porPapel, porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  banco,
  encerrarAssinatura,
  encerrarTudo,
  mudarStatusDaEmpresa,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { lancarOk } from '../../titulos/__tests__/apoio-de-alcada.js';
import { abertasEm, central, comNiveis, paginas, pedir } from './apoio-da-central.js';
import {
  aprovar,
  aprovarNa,
  editado,
  mudarVencimento,
  novaPessoa,
  ok,
  pendente,
  type Pessoa,
  rejeitar,
} from './apoio-de-decisoes.js';
import { variosPendentes } from './apoio-de-lote.js';
import {
  type Bancada,
  bancada,
  emailDe,
  mudarEquipe,
  numeroDo,
  pedidoPara,
  pedidosDoJob,
  WEB_ORIGEM,
} from './apoio-de-lembretes.js';
import { type Elenco, elenco, pendenteDe } from './apoio-do-elenco.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

type Gente = Readonly<Record<string, Pessoa>>;

/** O total de GET /aprovacoes; `null` quando a rota nem deixa ler ou não há nada. */
async function totalNaCentral(e: Elenco, por: Pessoa): Promise<number | null> {
  const { status } = await pedir(e.m, por, '/aprovacoes');
  if (status !== 200) {
    expect([401, 403]).toContain(status);
    return null;
  }
  const total = (await paginas(e.m, por, { limite: 2 })).flat().length;
  return total === 0 ? null : total;
}

const numeroPara = async (b: Bancada, empresa: string, quem: Pessoa): Promise<number | null> =>
  numeroDo(await b.enviar(pedidoPara(empresa, quem)));

/** Roda o job e confere, pessoa a pessoa: quem foi pedido, o e-mail e a central dizem o mesmo. */
async function conferir(e: Elenco, gente: Gente): Promise<Record<string, number>> {
  const b = bancada();
  const pedidos = await pedidosDoJob(b, e.empresa);
  const numeros: Record<string, number> = {};
  for (const [nome, quem] of Object.entries(gente)) {
    const doEmail = await numeroPara(b, e.empresa, quem);
    expect(doEmail, nome).toBe(await totalNaCentral(e, quem));
    expect(pedidos.includes(quem.usuarioId), nome).toBe(doEmail !== null);
    if (doEmail !== null) numeros[nome] = doEmail;
  }
  return numeros;
}

/** Todas as situações da D61 d numa empresa só; `gente` está toda no nível 1. */
async function empresaMista(): Promise<{ readonly e: Elenco; readonly gente: Gente }> {
  const base = await elenco([[['ana']]], { caio: { extras: ['titulos.aprovar'] } });
  const nova = async (opcoes: Parameters<typeof novaPessoa>[1]): Promise<Pessoa> =>
    novaPessoa(base.m, opcoes);
  const { caio, ana, bia, davi, eva, fabio } = base;
  const gente = {
    ...{ caio, ana, bia, davi, eva, fabio },
    financeiro: await nova({ papel: 'financeiro', extras: ['titulos.aprovar'] }),
    semVer: await nova({ negadas: ['titulos.ver'] }),
    negada: await nova({ negadas: ['titulos.aprovar'] }),
    operador: await nova({ papel: 'operador', extras: [] }),
    suspensa: await nova({}),
  };
  const ids = Object.values(gente).map(({ usuarioId }) => usuarioId);
  const e = { ...base, m: await comNiveis(base.m, porPessoas(1, 2, ids), porPapel(2, 1, 'aprovador')) };
  await mudarEquipe(e, gente.suspensa, 'suspender');
  return { e, gente };
}

/** O job passa por todas as empresas do banco de teste: o tempo cresce com os arquivos que rodaram antes. */
vi.setConfig({ testTimeout: 60_000 });

describe('O número do e-mail é o da central', () => {
  it('criador, editora, já decidiu, nível seguinte, papel, pessoa e permissões', async () => {
    const { e, gente } = await empresaMista();
    const { m, ana, bia, davi, eva } = e;
    await pendenteDe(e, '9000.01');
    await editado(m, (await pendenteDe(e, '9000.02')).t, bia);
    await ok(aprovar(m, (await pendenteDe(e, '9000.03')).id, ana));
    const noNivel2 = await pendenteDe(e, '9000.04');
    await ok(aprovar(m, noNivel2.id, ana));
    await ok(aprovarNa(m, 2, { id: noNivel2.id, por: davi }));
    await pendente({ ...m, ref: { ...m.ref, sessao: eva.sessao } }, '9000.05');
    await ok(rejeitar(m, (await pendenteDe(e, '9000.06')).id, bia));
    await lancarOk(m, '100.07');
    await pendente(await comNiveis(m, porPapel(1, 1, 'financeiro')), '9000.08');

    expect(await conferir(e, gente)).toEqual({
      caio: 1, // só o de Eva
      ana: 3, // decidiu dois
      bia: 4, // editou um
      davi: 4, // decidiu o que está no nível 2
      eva: 3, // criou um e não é aprovadora no nível 2
      fabio: 4,
      financeiro: 5, // o do papel dele, também
      semVer: 5,
    });
  });

  it('assinatura vencida com pendente: lembra, com o mesmo número (D64 e)', async () => {
    const e = await elenco([[['ana', 'bia']]]);
    await variosPendentes(e.m, 2);
    await encerrarAssinatura(e.m.assinaturaId);
    const { ana, bia, davi } = e;
    expect(await conferir(e, { ana, bia, davi })).toEqual({ ana: 2, bia: 2 });
  });

  it('a data é a da mais antiga que a pessoa decide, no dia de Brasília', async () => {
    const e = await elenco([['aprovador']]);
    const [antiga, nova] = await variosPendentes(e.m, 2);
    await abertasEm([
      [antiga?.id ?? '', '2026-12-09T15:00:00Z'],
      [nova?.id ?? '', '2026-12-12T02:59:59Z'], // 23:59:59 do dia 11 em Brasília
    ]);
    await ok(aprovar(e.m, antiga?.id ?? '', e.ana));
    const outra = await pendenteDe(e, '9100.00');
    await abertasEm([[outra.id, '2026-12-13T12:00:00Z']]);
    const [email] = await bancada().enviar(pedidoPara(e.empresa, e.bia));
    expect(email?.texto).toContain('O mais antigo espera desde 11/12/2026.');
  });
});

async function comNome(e: Elenco, nomeFantasia: string): Promise<void> {
  await banco.comSistema(async (tx) =>
    tx.organizacao.updateMany({ where: { id: e.empresa }, data: { nomeFantasia } }),
  );
}

describe('Empresas', () => {
  it.each(['suspensa', 'pendente', 'rejeitada'] as const)(
    'empresa %s: nem pedido, nem e-mail do pedido já feito',
    async (status) => {
      const e = await elenco([[['ana']]]);
      await pendenteDe(e);
      await mudarStatusDaEmpresa(e.empresa, status);
      const b = bancada();
      expect(await pedidosDoJob(b, e.empresa)).toEqual([]);
      expect(await numeroPara(b, e.empresa, e.ana)).toBeNull();
    },
  );

  it('Ana em duas empresas: dois e-mails, cada um com o seu nome e o seu número', async () => {
    const [a, b] = [await elenco([['aprovador']]), await elenco([['aprovador']])];
    await vincular(b.empresa, a.ana.usuarioId, { papel: 'aprovador' });
    await comNome(a, 'Padaria Sol');
    await comNome(b, 'Oficina Lua');
    await pendenteDe(a);
    await variosPendentes(b.m, 3);
    const banca = bancada();
    await banca.job.executar();
    const dela = [a, b]
      .flatMap(({ empresa }) => banca.pedidosDa(empresa))
      .filter(({ dados }) => dados.usuarioId === a.ana.usuarioId);
    expect(new Set(dela.map(({ chaveUnica }) => chaveUnica)).size).toBe(2);

    for (const { dados } of dela) await banca.enviar(dados);
    const para = await emailDe(a.ana);
    expect(banca.enviador.enviados).toMatchObject([
      { para, assunto: '"Padaria Sol": 1 título aguarda a sua aprovação' },
      { para, assunto: '"Oficina Lua": 3 títulos aguardam a sua aprovação' },
    ]);
  });
});

/** O que muda entre o job e o envio a Ana, que tinha dois; e o número do e-mail (`null`: não sai). */
const NO_MEIO: readonly (readonly [
  string,
  (e: Elenco, ids: readonly string[]) => Promise<unknown>,
  number | null,
])[] = [
  ['Ana decide um', async ({ m, ana }, [id = '']) => ok(aprovar(m, id, ana)), 1],
  ['Bia rejeita um', async ({ m, bia }, [id = '']) => ok(rejeitar(m, id, bia)), 1],
  [
    'Ana e Bia decidem os dois',
    async ({ m, ana, bia }, [um = '', dois = '']) => {
      await ok(aprovar(m, um, ana));
      await ok(aprovar(m, dois, bia));
    },
    null,
  ],
  ['chega mais um', async (e) => pendenteDe(e, '9500.00'), 3],
  ['Ana é suspensa', async (e) => mudarEquipe(e, e.ana, 'suspender'), null],
  [
    'a permissão é negada',
    async (e) => mudarEquipe(e, e.ana, { permissoesNegadas: ['titulos.aprovar'] }),
    null,
  ],
  [
    'Ana vira operadora',
    async (e) => mudarEquipe(e, e.ana, { papel: 'operador', permissoesExtra: [] }),
    null,
  ],
  ['a empresa é suspensa', async (e) => mudarStatusDaEmpresa(e.empresa, 'suspensa'), null],
  ['a assinatura vence', async (e) => encerrarAssinatura(e.m.assinaturaId), 2],
  [
    'a conta é desativada',
    async (e) =>
      banco.comSistema(async (tx) =>
        tx.usuario.updateMany({ where: { id: e.ana.usuarioId }, data: { ativo: false } }),
      ),
    null,
  ],
];

describe('Mudou entre o job e o envio', () => {
  it.each(NO_MEIO)('%s', async (_nome, mudar, esperado) => {
    const e = await elenco([[['ana', 'bia']]]);
    const pendentes = await variosPendentes(e.m, 2);
    const b = bancada();
    const pedidos = await pedidosDoJob(b, e.empresa);
    expect(pedidos).toEqual([e.ana.usuarioId, e.bia.usuarioId].sort());
    await mudar(
      e,
      pendentes.map(({ id }) => id),
    );
    expect(await numeroPara(b, e.empresa, e.ana)).toBe(esperado);
  });

  it('Ana vira editora do único título → não sai para ela, sai para Bia', async () => {
    const e = await elenco([[['ana', 'bia']]]);
    const { t } = await pendenteDe(e);
    const b = bancada();
    await b.job.executar();
    expect((await mudarVencimento(e.m, { t, por: e.ana })).status).toBe(200);
    expect(await numeroPara(b, e.empresa, e.ana)).toBeNull();
    expect(await numeroPara(b, e.empresa, e.bia)).toBe(1);
  });
});

describe('Pedido que não vale', () => {
  it('pedido antes da meia-noite de Brasília e processado depois: o de ontem não sai, o de hoje sai', async () => {
    const e = await elenco([[['ana']]]);
    await pendenteDe(e);
    let agora = new Date('2026-12-24T02:59:59Z'); // ainda dia 23 em Brasília
    const b = bancada({ agora: () => agora });
    await b.job.executar();
    const [deOntem] = b.pedidosDa(e.empresa);
    expect(deOntem?.dados.data).toBe('2026-12-23');

    agora = new Date('2026-12-24T03:00:00Z');
    expect(await b.enviar(deOntem?.dados)).toEqual([]);
    await b.job.executar();
    const [, deHoje] = b.pedidosDa(e.empresa);
    expect(deHoje?.chaveUnica).not.toBe(deOntem?.chaveUnica);
    expect(numeroDo(await b.enviar(deHoje?.dados))).toBe(1);
  });

  it('pessoa e empresa que não combinam, ou que não existem → nada', async () => {
    const [a, b] = [await elenco([['aprovador']]), await elenco([['aprovador']])];
    await pendenteDe(a);
    await pendenteDe(b);
    const banca = bancada();
    const ninguem = { usuarioId: crypto.randomUUID() };
    expect(await banca.enviar(pedidoPara(a.empresa, b.ana))).toEqual([]);
    expect(await banca.enviar(pedidoPara(b.empresa, a.ana))).toEqual([]);
    expect(await banca.enviar(pedidoPara(a.empresa, ninguem))).toEqual([]);
    expect(await banca.enviar(pedidoPara(crypto.randomUUID(), a.ana))).toEqual([]);
    expect(await numeroPara(banca, a.empresa, a.ana)).toBe(1);
  });
});

describe('O que o e-mail e o log dizem', () => {
  it('o e-mail inteiro: empresa, quantos e desde quando, e nada do título nem de pessoa', async () => {
    const e = await elenco([[['ana']]]);
    await comNome(e, 'Padaria Sol');
    const { t, id } = await pendenteDe(e, '9876.54');
    await abertasEm([[id, '2026-12-20T12:00:00Z']]);
    const b = bancada();
    await b.job.executar();
    const emails = await b.enviar(b.pedidosDa(e.empresa)[0]?.dados);
    const para = await emailDe(e.ana);
    expect(emails).toEqual([
      {
        para,
        assunto: '"Padaria Sol": 1 título aguarda a sua aprovação',
        texto:
          '"Padaria Sol": 1 título aguarda a sua aprovação no ZFlow. Ele espera desde 20/12/2026.\n\n' +
          `Para aprovar ou rejeitar, abra a central de aprovações:\n${WEB_ORIGEM}/aprovacoes\n\n` +
          'Se você participa de mais de uma empresa, confira se esta é a que está aberta no painel.',
      },
    ]);
    const fornecedor = (await central(e.m, e.ana)).dados[0]?.titulo.pessoa.nome ?? '';
    expect(fornecedor).not.toBe('');
    const tudo = JSON.stringify([emails, b.log]);
    for (const proibido of ['9876', '9.876', t.descricao, fornecedor, 'Usuário Teste']) {
      expect(tudo).not.toContain(proibido);
    }
    expect(b.log).toEqual([]);
  });

  it('o SMTP recusa citando o endereço → a falha sai da tarefa sem ele, e a tentativa seguinte envia', async () => {
    const e = await elenco([[['ana']]]);
    await pendenteDe(e);
    const b = bancada();
    const para = await emailDe(e.ana);
    b.enviador.falha = Object.assign(new Error(`550 <${para}> não existe`), {
      code: 'EENVELOPE',
      rejected: [para],
    });
    const erro: unknown = await b.enviar(pedidoPara(e.empresa, e.ana)).catch((falha: unknown) => falha);
    expect(erro).toEqual(new Error('o e-mail não foi aceito (EENVELOPE)'));
    expect(JSON.stringify([erro, Object.getOwnPropertyNames(erro)])).not.toContain(para);

    b.enviador.falha = null;
    expect(await numeroPara(b, e.empresa, e.ana)).toBe(1);
    expect(b.enviador.tentativas).toBe(2);
  });
});
