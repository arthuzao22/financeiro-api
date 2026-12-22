// S5.5c (QA) · GET /aprovacoes: o que entra e sai da central de quem aprova, os filtros, o cursor com os
// microssegundos do banco, o acesso e o isolamento entre empresas (RN-08, RN-09, D61, D64).
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools, inserirPessoa } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import {
  encerrarAssinatura,
  encerrarTudo,
  entrar,
  trocar,
  vincular,
} from '../../auth/__tests__/cenario-de-auth.js';
import { lancar, lancarOk } from '../../titulos/__tests__/apoio-de-alcada.js';
import { cancelarOk } from '../../titulos/__tests__/apoio-de-cancelamento.js';
import { editar, manual, parcela, parcelaEm, percentual } from '../../titulos/__tests__/apoio-de-edicao.js';
import { tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import { abertasEm, central, comNiveis, idsNaCentral, paginas, recusaDaCentral } from './apoio-da-central.js';
import {
  aprovar,
  aprovarNa,
  editado,
  type EmDecisao,
  type Mesa,
  mesa,
  novaPessoa,
  ok,
  pendente,
  rejeitar,
} from './apoio-de-decisoes.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

describe('O que está na central', () => {
  it('cada item traz título, regra, nível e as duas ações; id e versao servem para aprovar', async () => {
    const m = await mesa([[['ana', 'bia'], 2], [['davi']]]);
    const p = await pendente(m, '9000.10');

    const [item] = (await central(m, m.ana)).dados;
    expect(item).toMatchObject({
      id: p.id,
      versao: 1,
      status: 'pendente',
      motivo: 'criacao',
      regra: m.regra,
      nivelAtual: 1,
      quantidadeDeNiveis: 2,
      titulo: {
        id: p.t.id,
        descricao: p.t.descricao,
        status: 'aguardando_aprovacao',
        pessoa: { id: m.ref.pessoaId },
        valorTotal: '9000.10',
        primeiroVencimento: '2027-03-10',
      },
      acoesPermitidas: ['aprovar', 'rejeitar'],
    });

    for (const [versao, por] of [m.ana, m.bia, m.davi].entries()) {
      const [lido] = (await central(m, por)).dados;
      expect(lido?.versao).toBe(versao + 1);
      await ok(aprovarNa(m, lido?.versao ?? 0, { id: lido?.id ?? '', por }));
    }
  });

  it('muda de nível: sai de quem decidiu e do nível cumprido, aparece no seguinte', async () => {
    const m = await mesa([[['ana', 'bia'], 2], [['davi']]]);
    const { id } = await pendente(m);
    const quem = async (): Promise<string[][]> =>
      Promise.all([m.ana, m.bia, m.davi].map(async (por) => idsNaCentral(m, por)));

    expect(await quem()).toEqual([[id], [id], []]);
    await ok(aprovar(m, id, m.ana));
    expect(await quem()).toEqual([[], [id], []]);
    await ok(aprovarNa(m, 2, { id, por: m.bia }));
    expect(await quem()).toEqual([[], [], [id]]);
    await ok(aprovarNa(m, 3, { id, por: m.davi }));
    expect(await quem()).toEqual([[], [], []]);
  });

  it.each<readonly [string, (m: Mesa, p: EmDecisao) => Promise<unknown>]>([
    ['aprovar', async (m, p) => ok(aprovar(m, p.id, m.ana))],
    ['rejeitar', async (m, p) => ok(rejeitar(m, p.id, m.ana))],
    ['cancelar', async (m, p) => cancelarOk({ ...m, t: p.t })],
  ])('%s tira a solicitação da central de todos, e só ela', async (_acao, agir) => {
    const m = await mesa();
    const [p, outra] = [await pendente(m), await pendente(m, '9000.01')];

    await agir(m, p);

    for (const por of [m.ana, m.bia, m.davi]) expect(await idsNaCentral(m, por)).toEqual([outra.id]);
  });

  it('edição sensível: a solicitação velha dá lugar à nova, menos para quem editou', async () => {
    const m = await mesa();
    const p = await pendente(m);

    const nova = await editado(m, p.t, m.bia);

    expect(nova.id).not.toBe(p.id);
    expect(await idsNaCentral(m, m.ana)).toEqual([nova.id]);
    expect(await idsNaCentral(m, m.davi)).toEqual([nova.id]);
    expect(await idsNaCentral(m, m.bia)).toEqual([]);
    expect((await central(m, m.ana)).dados[0]).toMatchObject({
      motivo: 'alteracao',
      titulo: { primeiroVencimento: nova.t.parcelas[0]?.vencimento },
    });
  });

  it('título abaixo da alçada nunca entra', async () => {
    const m = await mesa();
    expect((await lancarOk(m, '4999.99')).status).toBe('aberto');
    expect(await idsNaCentral(m, m.ana)).toEqual([]);
  });
});

describe('Filtros', () => {
  it('valor mínimo e máximo são inclusivos, ao centavo', async () => {
    const m = await mesa();
    const ids: string[] = [];
    for (const valor of ['9000.00', '9000.01', '9000.02']) ids.push((await pendente(m, valor)).id);
    const [a = '', b = '', c = ''] = ids;

    expect(await idsNaCentral(m, m.ana, '?valorMinimo=9000.01')).toEqual([b, c]);
    expect(await idsNaCentral(m, m.ana, '?valorMaximo=9000.01')).toEqual([a, b]);
    expect(await idsNaCentral(m, m.ana, '?valorMinimo=9000.01&valorMaximo=9000.01')).toEqual([b]);
    expect(await idsNaCentral(m, m.ana, '?valorMinimo=9000.03')).toEqual([]);
  });

  it('pessoa: só os títulos dela; pessoa que não existe na empresa → vazia', async () => {
    const m = await mesa();
    const pessoaId = await inserirPessoa({ organizacaoId: m.ref.empresa, ehFornecedor: true });
    await pendente(m);
    const t = await lancarOk(m, '9000.00', { pessoaId });

    const { dados } = await central(m, m.ana, `?pessoaId=${pessoaId}`);

    expect(dados.map((s) => [s.titulo.id, s.titulo.pessoa.id])).toEqual([[t.id, pessoaId]]);
    expect(await idsNaCentral(m, m.ana, `?pessoaId=${randomUUID()}`)).toEqual([]);
  });

  it('vencimentoAte: qualquer parcela não cancelada até o dia, inclusive', async () => {
    const m = await mesa();
    const duas = manual(parcela('4500.00', '2027-03-10'), parcela('4500.00', '2027-05-10'));
    const rateio = percentual([m.ref.categorias[0], '100']);
    const t = tituloDe(await lancar(m, '9000.00', { parcelamento: duas, rateio }));
    const ate = async (dia: string): Promise<string[]> =>
      (await central(m, m.ana, `?vencimentoAte=${dia}`)).dados.map((s) => s.titulo.id);

    expect([await ate('2027-03-09'), await ate('2027-03-10')]).toEqual([[], [t.id]]);

    const soASegunda = manual(parcela('9000.00', '2027-05-10', parcelaEm(t, 1).id));
    const corpo = { versao: t.versao, justificativa: 'Sem a entrada', parcelamento: soASegunda };
    const resposta = await editar(m.app, m.caio.sessao, { id: t.id, corpo });
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);

    expect([await ate('2027-05-09'), await ate('2027-05-10')]).toEqual([[], [t.id]]);
  });

  it('juntos, valem todos', async () => {
    const m = await mesa();
    const { id } = await pendente(m, '9000.00');
    await pendente(m, '9500.00');
    const comuns = `pessoaId=${m.ref.pessoaId}&valorMaximo=9000`;

    expect(await idsNaCentral(m, m.ana, `?${comuns}&vencimentoAte=2027-03-10`)).toEqual([id]);
    expect(await idsNaCentral(m, m.ana, `?${comuns}&vencimentoAte=2027-03-09`)).toEqual([]);
  });
});

const emCursor = (posicao: unknown): string => Buffer.from(JSON.stringify(posicao)).toString('base64url');
const ABERTA_EM = '2026-01-01T10:00:00.123456Z';

describe('Consulta inválida → 400', () => {
  it('filtros e cursor', async () => {
    const m = await mesa();
    const id = randomUUID();
    const casos: readonly (readonly [consulta: string, codigo: string])[] = [
      ['valorMinimo=9000.01&valorMaximo=9000', 'validacao'],
      ['valorMinimo=9000.001', 'validacao'],
      ['valorMinimo=9.000,00', 'validacao'],
      ['valorMaximo=-1', 'validacao'],
      ['valorMinimo=1&valorMinimo=2', 'validacao'],
      ['vencimentoAte=2027-02-29', 'validacao'],
      ['vencimentoAte=0000-01-01', 'validacao'],
      ['pessoaId=1', 'validacao'],
      ['limite=0', 'validacao'],
      ['limite=201', 'validacao'],
      ['status=aprovada', 'validacao'],
      [`organizacaoId=${m.ref.empresa}`, 'validacao'],
      ['cursor=xx', 'cursor_invalido'],
      [`cursor=${emCursor({ id })}`, 'cursor_invalido'],
      [`cursor=${emCursor({ abertaEm: ABERTA_EM, id: 'x' })}`, 'cursor_invalido'],
      [`cursor=${emCursor({ abertaEm: '2026-01-01T10:00:00.123Z', id })}`, 'cursor_invalido'],
      [`cursor=${emCursor({ abertaEm: '2026-13-01T10:00:00.123456Z', id })}`, 'cursor_invalido'],
      [`cursor=${emCursor({ abertaEm: `${ABERTA_EM}' or 1=1 --`, id })}`, 'cursor_invalido'],
      [`cursor=${emCursor({ abertaEm: ABERTA_EM, id, organizacaoId: id })}`, 'cursor_invalido'],
      [`cursor=${emCursor([ABERTA_EM, id])}`, 'cursor_invalido'],
    ];
    for (const [consulta, codigo] of casos) {
      expect(await recusaDaCentral(m, m.ana, `?${consulta}`), consulta).toBe(`400 ${codigo}`);
    }
  });
});

const noInstante = (fracao: string): string => `2026-01-01 10:00:00.${fracao}+00`;

/** Seis pendentes: duas no mesmo instante, vizinhas a 1 microssegundo. Devolve os ids na ordem certa. */
async function seisQuaseJuntas(m: Mesa): Promise<string[]> {
  const ids: string[] = [];
  for (const i of [0, 1, 2, 3, 4, 5]) ids.push((await pendente(m, `900${String(i)}.00`)).id);
  const [a = '', b = '', c = '', d = '', e = '', f = ''] = ids;
  await abertasEm([
    [f, noInstante('123455')],
    [e, noInstante('123456')],
    [d, noInstante('123457')],
    [c, noInstante('123457')],
    [b, noInstante('123999')],
    [a, noInstante('124000')],
  ]);
  return [f, e, ...[c, d].toSorted(), b, a];
}

describe('Paginação', () => {
  it('mesmo instante e 1 microssegundo de diferença: nenhuma repete nem some, em qualquer limite', async () => {
    const m = await mesa();
    const certos = await seisQuaseJuntas(m);

    for (const limite of [1, 2, 3, 4, 5]) {
      const lidas = await paginas(m, m.ana, { limite });
      expect(lidas.flat(), `limite ${String(limite)}`).toEqual(certos);
      expect(lidas).toHaveLength(Math.ceil(certos.length / limite));
    }
    expect(await paginas(m, m.ana, { limite: 6 })).toEqual([certos]);
  });

  it('com filtro, o cursor segue dentro do filtro', async () => {
    const m = await mesa();
    const certos = await seisQuaseJuntas(m);
    const lidas = await paginas(m, m.ana, { limite: 1, filtros: '&valorMinimo=9001&valorMaximo=9004' });
    expect(lidas.flat()).toEqual(certos.slice(1, 5));
  });

  it('o que está no meio e não é de quem lê não encurta a página', async () => {
    const m = await mesa();
    const [a, b, c] = [await pendente(m), await pendente(m, '9000.01'), await pendente(m, '9000.02')];
    await editado(m, b.t, m.ana);
    expect(await paginas(m, m.ana, { limite: 2 })).toEqual([[a.id, c.id]]);
  });

  it('decidir a página lida não faz a próxima pular ninguém', async () => {
    const m = await mesa();
    const certos = await seisQuaseJuntas(m);
    const primeira = await central(m, m.ana, '?limite=2');
    for (const { id } of primeira.dados) await ok(aprovar(m, id, m.ana));

    const depois = await central(m, m.ana, `?limite=2&cursor=${primeira.meta.proximoCursor ?? ''}`);

    expect(depois.dados.map((s) => s.id)).toEqual(certos.slice(2, 4));
  });
});

describe('Quem entra na central', () => {
  it('sem sessão → 401; sem titulos.aprovar (operador, aprovador com ela negada) → 403', async () => {
    const m = await mesa();
    const operador = await novaPessoa(m, { papel: 'operador' });
    const semPermissao = await novaPessoa(m, { negadas: ['titulos.aprovar'] });
    await comNiveis(m, porPessoas(1, 1, [operador.usuarioId, semPermissao.usuarioId]));
    await pendente(m);

    expect((await request(m.app).get('/api/v1/aprovacoes')).status).toBe(401);
    for (const por of [operador, semPermissao]) {
      expect(await recusaDaCentral(m, por)).toBe('403 sem_permissao');
    }
  });

  it('quem aprova em duas empresas vê, em cada uma, só as dela', async () => {
    const [m1, m2] = [await mesa(), await mesa()];
    await vincular(m2.ref.empresa, m1.ana.usuarioId, { papel: 'aprovador' });
    await comNiveis(m2, porPessoas(1, 1, [m1.ana.usuarioId]));
    const [p1, p2] = [await pendente(m1), await pendente(m2)];
    const ana = { ...m1.ana, sessao: await entrar(m1.app, m1.ana.email) };

    for (const [empresa, id] of [
      [m1.ref.empresa, p1.id],
      [m2.ref.empresa, p2.id],
    ] as const) {
      expect((await trocar(m1.app, ana.sessao, empresa)).status).toBe(200);
      expect(await idsNaCentral(m1, ana)).toEqual([id]);
    }
    expect(await idsNaCentral(m1, ana, `?pessoaId=${m1.ref.pessoaId}`)).toEqual([]);
  });

  it('cursor tirado numa empresa não abre a outra', async () => {
    const [m1, m2] = [await mesa(), await mesa()];
    await pendente(m1);
    await pendente(m1, '9000.01');
    const p2 = await pendente(m2);
    const { meta } = await central(m1, m1.ana, '?limite=1');

    expect(await idsNaCentral(m2, m2.ana, `?cursor=${meta.proximoCursor ?? ''}`)).toEqual([p2.id]);
  });

  it('assinatura vencida: segue enquanto houver pendente; sem nenhuma → 403 modulo_inativo (D64 e)', async () => {
    const m = await mesa();
    const [a, b] = [await pendente(m), await pendente(m, '9000.01')];
    await encerrarAssinatura(m.assinaturaId);

    expect(await idsNaCentral(m, m.ana)).toEqual([a.id, b.id]);
    await ok(aprovar(m, a.id, m.ana));
    expect(await idsNaCentral(m, m.ana)).toEqual([b.id]);
    await ok(rejeitar(m, b.id, m.ana));
    expect(await recusaDaCentral(m, m.ana)).toBe('403 modulo_inativo');
  });

  it('o papel vale o de agora, não o de quando a solicitação abriu', async () => {
    const m = await mesa();
    const { id } = await pendente(m);
    await dono.query(
      `update organizacao_usuarios set papel = 'operador', versao = versao + 1 where id = $1`,
      [m.ana.vinculoId],
    );
    expect(await recusaDaCentral(m, m.ana)).toBe('403 sem_permissao');
    expect(await idsNaCentral(m, m.bia)).toEqual([id]);
  });
});
