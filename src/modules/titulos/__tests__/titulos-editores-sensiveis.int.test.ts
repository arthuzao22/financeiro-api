// S5.5a · PATCH /titulos/:id e a lista de editores sensíveis (RN-08, RN-10; D64 n): todos os que
// mudaram campo sensível desde a última aprovação (ou desde a criação) ficam impedidos de decidir.
// `editarNaAlcada` confere a lista, status, versão, solicitações e auditoria em cada edição.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { decidir, ultimaSolicitacao } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools, esperarQuemEspera } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { type Comando, comPausa, quemEspera, statusDe } from './apoio-de-corridas.js';
import { type Cena, editar, ler, recusaDe } from './apoio-de-edicao.js';
import {
  aprovado,
  type CenaDaEdicao,
  cenaDaEdicao,
  cenaDe,
  comTotal,
  comVencimento,
  type EdicaoEsperada,
  editarNaAlcada,
  emAprovacao,
  fotografar,
  JUSTIFICATIVA,
  lancado,
  rejeitado,
} from './apoio-de-edicao-com-alcada.js';
import { type Titulo, tituloDe } from './cenario-de-titulos.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

interface Editor {
  readonly cena: Cena;
  readonly usuarioId: string;
}

interface Equipe {
  readonly cena: CenaDaEdicao;
  readonly bia: Editor;
  readonly davi: Editor;
  /** Quem criou o título. */
  readonly caio: Editor;
}

async function equipe(): Promise<Equipe> {
  const cena = await cenaDaEdicao();
  return {
    cena,
    bia: { cena: cena.bia, usuarioId: cena.biaId },
    davi: { cena: await cenaDe(cena, cena.davi.email), usuarioId: cena.davi.usuarioId },
    caio: { cena, usuarioId: cena.ref.usuarioId },
  };
}

const NAO_SENSIVEL: EdicaoEsperada = { efeito: 'edita', campos: [], alcada: null };
const comRegra = (cena: CenaDaEdicao, efeito: 'volta' | 'reinicia', campos: string[]): EdicaoEsperada => ({
  efeito,
  campos,
  regra: cena.r1,
  alcada: 'com_regra',
});

const editoresDe = async (t: Titulo): Promise<readonly string[]> => (await fotografar(t.id)).editores;

/** `por` muda o vencimento de um título em aprovação: a alçada reinicia. */
async function mudarVencimento(
  cena: CenaDaEdicao,
  t: Titulo,
  [por, data]: readonly [Editor, string],
): Promise<Titulo> {
  const esperada = comRegra(cena, 'reinicia', ['vencimento']);
  return editarNaAlcada(cena, { t, corpo: comVencimento(t, data), por }, esperada);
}

const decisaoDe = async (t: Titulo, usuarioId: string, nivel: number): Promise<unknown> => {
  const { id: solicitacaoId, organizacaoId } = (await ultimaSolicitacao(t.id)) ?? {
    id: '',
    organizacaoId: '',
  };
  return decidir({ organizacaoId, solicitacaoId, usuarioId, nivel });
};

describe('Em aprovação (D64 n)', () => {
  it('Bia edita e Davi edita depois → os dois na lista, e Bia, que não foi a última, não decide', async () => {
    const { cena, bia, davi } = await equipe();
    const t = await emAprovacao(cena, await lancado(cena, '9000.00'));

    const t2 = await mudarVencimento(cena, t, [bia, '2027-04-20']);
    await mudarVencimento(cena, t2, [davi, '2027-04-25']);

    expect(await editoresDe(t)).toEqual([bia.usuarioId, davi.usuarioId]);
    await expect(decisaoDe(t, bia.usuarioId, 1)).rejects.toMatchObject({
      code: '42501',
      message: 'aprovacao_decisoes: quem fez edição sensível não decide',
    });
    await decisaoDe(t, cena.ana, 1);
  });

  it('Bia, Davi e Bia de novo → cada um aparece uma vez, na ordem da primeira edição', async () => {
    const { cena, bia, davi } = await equipe();
    const t = await lancado(cena, '9000.00');

    const t2 = await mudarVencimento(cena, t, [bia, '2027-04-20']);
    const t3 = await mudarVencimento(cena, t2, [davi, '2027-04-25']);
    await mudarVencimento(cena, t3, [bia, '2027-04-26']);

    expect(await editoresDe(t)).toEqual([bia.usuarioId, davi.usuarioId]);
  });

  it('edição não sensível não entra, nem antes nem depois de uma sensível', async () => {
    const { cena, bia, davi } = await equipe();
    const t = await lancado(cena, '9000.00');

    const t2 = await editarNaAlcada(cena, { t, corpo: { descricao: 'Loja nova' }, por: davi }, NAO_SENSIVEL);
    expect(await editoresDe(t)).toEqual([]);
    const t3 = await mudarVencimento(cena, t2, [bia, '2027-04-20']);
    await editarNaAlcada(cena, { t: t3, corpo: { competencia: '2027-04' }, por: davi }, NAO_SENSIVEL);

    expect(await editoresDe(t)).toEqual([bia.usuarioId]);
  });
});

describe('A lista só recomeça depois da aprovação', () => {
  it('Bia e Caio editam, aprovam, Davi edita → só Davi; Bia edita de novo → Davi e Bia', async () => {
    const { cena, bia, davi, caio } = await equipe();
    const t = await lancado(cena, '9000.00');
    const t2 = await mudarVencimento(cena, t, [bia, '2027-04-20']);
    const t3 = await mudarVencimento(cena, t2, [caio, '2027-04-25']);
    const t4 = await aprovado(cena, t3);
    expect(await editoresDe(t)).toEqual([bia.usuarioId, caio.usuarioId]);

    const corpo = { ...comVencimento(t4, '2027-04-26'), justificativa: JUSTIFICATIVA };
    const t5 = await editarNaAlcada(
      cena,
      { t: t4, corpo, por: davi },
      comRegra(cena, 'volta', ['vencimento']),
    );
    expect(await editoresDe(t)).toEqual([davi.usuarioId]);
    await mudarVencimento(cena, t5, [bia, '2027-04-27']);

    expect(await editoresDe(t)).toEqual([davi.usuarioId, bia.usuarioId]);
  });

  it('aprovado, edição não sensível → a lista de antes e a aprovação ficam', async () => {
    const { cena, bia, davi } = await equipe();
    const t = await mudarVencimento(cena, await lancado(cena, '9000.00'), [bia, '2027-04-20']);
    const t2 = await aprovado(cena, t);

    await editarNaAlcada(cena, { t: t2, corpo: { descricao: 'Loja nova' }, por: davi }, NAO_SENSIVEL);

    expect(await editoresDe(t)).toEqual([bia.usuarioId]);
  });

  it('rejeitar não zera: Bia edita, Ana rejeita, Davi edita → Bia e Davi', async () => {
    const { cena, bia, davi } = await equipe();
    const t = await mudarVencimento(cena, await lancado(cena, '9000.00'), [bia, '2027-04-20']);
    const t2 = await rejeitado(cena, t);

    await editarNaAlcada(
      cena,
      { t: t2, corpo: comVencimento(t2, '2027-04-25'), por: davi },
      { efeito: 'edita', campos: ['vencimento'], alcada: null },
    );

    expect(await editoresDe(t)).toEqual([bia.usuarioId, davi.usuarioId]);
  });

  it('dispensar não zera: Bia edita, Davi tira de toda regra, Caio traz de volta → os três', async () => {
    const { cena, bia, davi, caio } = await equipe();
    const t = await mudarVencimento(cena, await lancado(cena, '9000.00'), [bia, '2027-04-20']);

    const t2 = await editarNaAlcada(
      cena,
      { t, corpo: comTotal(t, '4000.00'), por: davi },
      { efeito: 'dispensa', campos: ['valor', 'vencimento', 'rateio'], alcada: 'sem_regra' },
    );
    const volta = comRegra(cena, 'volta', ['valor', 'rateio']);
    await editarNaAlcada(cena, { t: t2, corpo: comTotal(t2, '9000.00'), por: caio }, volta);

    expect(await editoresDe(t)).toEqual([bia, davi, caio].map((p) => p.usuarioId));
  });
});

describe('Título aberto, nunca aprovado e sem regra', () => {
  it('também acumula: quem editou abaixo da regra segue impedido quando o título cai nela', async () => {
    const { cena, bia, davi, caio } = await equipe();
    const t = await lancado(cena, '4000.00');
    const semRegra: EdicaoEsperada = { efeito: 'edita', campos: ['valor', 'rateio'], alcada: 'sem_regra' };

    const t2 = await editarNaAlcada(cena, { t, corpo: comTotal(t, '4100.00'), por: bia }, semRegra);
    const t3 = await editarNaAlcada(cena, { t: t2, corpo: comTotal(t2, '4200.00'), por: davi }, semRegra);
    const volta = comRegra(cena, 'volta', ['valor', 'rateio']);
    await editarNaAlcada(cena, { t: t3, corpo: comTotal(t3, '9000.00'), por: caio }, volta);

    expect(await editoresDe(t)).toEqual([bia, davi, caio].map((p) => p.usuarioId));
    await expect(decisaoDe(t, bia.usuarioId, 1)).rejects.toMatchObject({ code: '42501' });
  });
});

/** Edita o vencimento na versão de `t`, sem conferir a resposta. */
async function tentar(t: Titulo, por: Editor, data: string): Promise<Response> {
  const corpo = { versao: t.versao, justificativa: JUSTIFICATIVA, ...comVencimento(t, data) };
  return editar(por.cena.app, por.cena.ref.sessao, { id: t.id, corpo });
}

const travarTitulo = (t: Titulo): Comando => ['select 1 from titulos where id = $1 for update', [t.id]];

/** As duas disputam a linha do título: `primeira` na frente da fila, `segunda` atrás. */
async function disputar(
  t: Titulo,
  primeira: () => Promise<Response>,
  segunda: () => Promise<Response>,
): Promise<[Response, Response]> {
  return comPausa([travarTitulo(t)], async ({ pid, soltar }) => {
    const naFrente = primeira();
    const pidDaPrimeira = await quemEspera(pid);
    const atras = segunda();
    await esperarQuemEspera(pidDaPrimeira);
    await soltar();
    return Promise.all([naFrente, atras]);
  });
}

describe('Duas pessoas editando ao mesmo tempo', () => {
  it.each([
    ['em aprovação', '9000.00', false],
    ['aprovado', '9000.00', true],
    ['aberto sem regra', '4000.00', false],
  ])('%s: a segunda leva 409 e não entra na lista; ao repetir, entra', async (_caso, valor, aprovar) => {
    const { cena, bia, davi } = await equipe();
    const novo = await lancado(cena, valor);
    const t = aprovar ? await aprovado(cena, novo) : novo;

    const [deBia, deDavi] = await disputar(
      t,
      async () => tentar(t, bia, '2027-04-20'),
      async () => tentar(t, davi, '2027-04-25'),
    );

    statusDe(deBia, 200);
    expect(recusaDe(deDavi)).toMatchObject({ status: 409, codigo: 'estado_alterado' });
    expect(await editoresDe(t)).toEqual([bia.usuarioId]);
    const relido = tituloDe(await ler(davi.cena, t.id));
    statusDe(await tentar(relido, davi, '2027-04-25'), 200);
    expect(await editoresDe(t)).toEqual([bia.usuarioId, davi.usuarioId]);
  });

  it('soltas, sem pausa → a lista tem exatamente quem recebeu 200', async () => {
    const { cena, bia, davi } = await equipe();
    const t = await lancado(cena, '9000.00');

    const respostas = await Promise.all([tentar(t, bia, '2027-04-20'), tentar(t, davi, '2027-04-25')]);

    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    const gravou = respostas[0].status === 200 ? bia : davi;
    expect(await editoresDe(t)).toEqual([gravou.usuarioId]);
  });
});
