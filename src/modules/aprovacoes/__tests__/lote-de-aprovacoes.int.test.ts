// S5.5d (QA) · POST /aprovacoes/lote no Postgres real (RN-08, RN-09, RN-18, D65 c): os cenários L01 a L20
// do finance-analyst, fora as corridas. Tudo ou nada: em toda recusa, nenhum título muda nem é auditado.
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarAssinatura, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { regraNa } from '../../titulos/__tests__/apoio-de-alcada.js';
import { auditoriasCompletas, fotografar } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import { recusaDe } from '../../titulos/__tests__/apoio-de-edicao.js';
import { comNiveis, idsNaCentral } from './apoio-da-central.js';
import {
  aprovar,
  decisoesDa,
  editado,
  type EmDecisao,
  type Mesa,
  mesa,
  novaPessoa,
  ok,
  pendente,
  rejeitar,
  tituloAgora,
} from './apoio-de-decisoes.js';
import {
  corpoDoLote,
  enviar,
  type Item,
  lidas,
  lote,
  loteOk,
  novaEva,
  reaplicar,
  recusadosDe,
  resumoDo,
  semMudar,
  tituloDoReaplicar,
  variosPendentes,
} from './apoio-de-lote.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const daAna = (m: Mesa): string => m.ana.usuarioId;

/** T1 a T4 do parecer: uma regra por faixa, cada título numa situação diferente para Ana. */
async function osQuatro(): Promise<{ readonly m: Mesa; readonly itens: readonly EmDecisao[] }> {
  const m = await mesa();
  const [ana, bia, davi] = [m.ana.usuarioId, m.bia.usuarioId, m.davi.usuarioId];
  await dono.query('update regras_aprovacao set ativo = false where id = $1', [m.regra.id]);
  const faixas = [
    ['6000.00', '6999.99', [porPessoas(1, 2, [ana, bia])]],
    ['7000.00', '8999.99', [porPessoas(1, 1, [bia]), porPessoas(2, 1, [ana])]],
    ['9000.00', '9999.99', [porPessoas(1, 1, [ana])]],
    ['10000.00', null, [porPessoas(1, 1, [ana]), porPessoas(2, 1, [davi])]],
  ] as const;
  for (const [valorMinimo, valorMaximo, niveis] of faixas) {
    await regraNa(m, { nome: valorMinimo, valorMinimo, valorMaximo, niveis });
  }
  const itens: EmDecisao[] = [];
  for (const valor of ['9000.00', '12500.50', '6000.00', '7000.00']) itens.push(await pendente(m, valor));
  await ok(aprovar(m, itens[3]?.id ?? '', m.bia));
  return { m, itens };
}

describe('Lote aceito', () => {
  it('L01: um item tem o mesmo efeito e a mesma auditoria da aprovação individual', async () => {
    const m = await mesa();
    const [noLote, sozinho] = [await pendente(m), await pendente(m, '9000.01')];

    const [dto] = await loteOk(m, m.ana, [noLote]);
    const individual = await ok(aprovar(m, sozinho.id, m.ana));

    expect({ ...dto, id: '', abertaEm: '', titulo: dto?.titulo.status }).toEqual({
      ...individual,
      id: '',
      abertaEm: '',
      titulo: individual.titulo.status,
    });
    const acoes = async ({ t }: EmDecisao): Promise<unknown[]> =>
      (await auditoriasCompletas(t.id)).map((r) => [r.acao, r.usuario_id]);
    expect(await acoes(noLote)).toEqual(await acoes(sozinho));
    const semDatas = async ({ t }: EmDecisao): Promise<unknown> => {
      const { aprovadoEm, ...foto } = await fotografar(t.id);
      return { ...foto, aprovado: aprovadoEm !== null };
    };
    expect(await semDatas(noLote)).toEqual(await semDatas(sozinho));
  });

  it('L02: abre, muda de nível ou só conta, cada um pela sua regra; quatro decisões num COMMIT só', async () => {
    const { m, itens } = await osQuatro();
    const [t1, t2, t3, t4] = itens;
    if (t1 === undefined || t2 === undefined || t3 === undefined || t4 === undefined) throw new Error();

    const dados = await loteOk(m, m.ana, [t1], [t2], [t3], [t4, 2]);

    expect(
      dados.map((s) => [s.status, s.nivelAtual, s.versao, s.titulo.status, s.titulo.valorTotal]),
    ).toEqual([
      ['aprovada', 1, 2, 'aberto', '9000.00'],
      ['pendente', 2, 2, 'aguardando_aprovacao', '12500.50'],
      ['pendente', 1, 2, 'aguardando_aprovacao', '6000.00'],
      ['aprovada', 2, 3, 'aberto', '7000.00'],
    ]);
    const resumos: string[][] = [];
    for (const { t } of itens) resumos.push(await resumoDo(t.id));
    expect(resumos).toEqual([
      ['aberto', 'aprovada 1 1'],
      ['aguardando_aprovacao', 'pendente 2 1'],
      ['aguardando_aprovacao', 'pendente 1 1'],
      ['aberto', 'aprovada 2 2'],
    ]);
    const transacoes = new Set<string | undefined>();
    for (const { t } of itens) transacoes.add((await auditoriasCompletas(t.id)).at(-1)?.transacao);
    expect(transacoes.size).toBe(1);
    expect(await idsNaCentral(m, m.ana)).toEqual([]);
    expect(await idsNaCentral(m, m.bia)).toEqual([t3.id]);
    expect(await idsNaCentral(m, m.davi)).toEqual([t2.id]);
  });

  it('L15: 50 títulos, em ordem trocada, numa chamada só; a soma não muda a alçada', async () => {
    const m = await mesa();
    const todos = (await variosPendentes(m, 50)).toReversed();
    const itens = todos.map((p): Item => [p]);

    const dados = await loteOk(m, m.ana, ...itens);

    expect(dados.every((s) => s.status === 'aprovada' && s.titulo.status === 'aberto')).toBe(true);
    const { rows } = await dono.query(
      `select t.status, (t.aprovado_em is not null) as aprovado, count(*)::int as titulos, count(d.id)::int as decisoes
         from titulos t join solicitacoes_aprovacao s on s.titulo_id = t.id
         left join aprovacao_decisoes d on d.solicitacao_id = s.id and d.usuario_id = $2
        where t.organizacao_id = $1 group by 1, 2`,
      [m.ref.empresa, daAna(m)],
    );
    expect(rows).toEqual([{ status: 'aberto', aprovado: true, titulos: 50, decisoes: 50 }]);
  }, 60_000);

  it('mesma chave de idempotência: a mesma resposta, uma decisão só por título', async () => {
    const m = await mesa([[['ana', 'bia'], 2]]);
    const [a, b] = [await pendente(m), await pendente(m, '9000.01')];
    const envio = { por: m.ana, corpo: corpoDoLote([[a], [b]]), chave: novaChave('s55d') };

    const primeira = await enviar(m, '/aprovacoes/lote', envio);
    const segunda = await enviar(m, '/aprovacoes/lote', envio);

    lidas(primeira, [[a], [b]]);
    expect([segunda.status, segunda.body]).toEqual([200, primeira.body]);
    for (const { id } of [a, b]) expect(await decisoesDa(id)).toHaveLength(1);
  });

  it('L19: vencida, o lote aprova as últimas e o módulo se desliga; repetir a chave → modulo_inativo', async () => {
    const m = await mesa();
    const [a, b] = [await pendente(m), await pendente(m, '9000.01')];
    await encerrarAssinatura(m.assinaturaId);
    const envio = { por: m.ana, corpo: corpoDoLote([[a], [b]]), chave: novaChave('s55d') };

    lidas(await enviar(m, '/aprovacoes/lote', envio), [[a], [b]]);

    expect(recusaDe(await enviar(m, '/aprovacoes/lote', envio))).toMatchObject({
      status: 403,
      codigo: 'modulo_inativo',
    });
    for (const { t, id } of [a, b]) {
      expect((await tituloAgora(m, t.id)).status).toBe('aberto');
      expect(await decisoesDa(id)).toHaveLength(1);
    }
  });
});

/** Valor diferente a cada um, pela conferência de duplicidade (RN-07b). */
let bons = 0;

/** O bom vai junto e tem de ficar como estava; devolve os recusados do segundo item. */
async function comUmBom(m: Mesa, ruim: EmDecisao, versao = 1): Promise<unknown> {
  bons += 1;
  const bom = await pendente(m, `9999.${String(bons).padStart(2, '0')}`);
  return recusadosDe(await semMudar([bom, ruim], async () => lote(m, m.ana, [bom], [ruim, versao])));
}

describe('Um item recusado derruba o lote', () => {
  it('L03: título que ela criou → aprovador_e_criador', async () => {
    const m = await mesa();
    const autora = await novaPessoa(m, { extras: ['titulos.criar', 'titulos.editar'] });
    await comNiveis(m, porPessoas(1, 1, [autora.usuarioId]));
    const [alheio, proprio] = [
      await pendente(m),
      await pendente({ ...m, ref: { ...m.ref, sessao: autora.sessao } }, '9000.01'),
    ];

    const resposta = await semMudar([alheio, proprio], async () => lote(m, autora, [alheio], [proprio]));

    expect(recusadosDe(resposta)).toEqual([{ id: proprio.id, codigo: 'aprovador_e_criador' }]);
  });

  it('L04: título que ela editou, mesmo com outra pessoa editando depois → aprovador_e_editor', async () => {
    const m = await mesa();
    const daPrimeira = await editado(m, (await pendente(m)).t, m.ana);
    const ruim = await editado(m, daPrimeira.t, m.bia);
    expect(await comUmBom(m, ruim)).toEqual([{ id: ruim.id, codigo: 'aprovador_e_editor' }]);
  });

  it('L05 e L06: fora do nível; já decidiu', async () => {
    const m = await mesa([[['bia']]]);
    const fora = await pendente(m);
    await comNiveis(m, porPessoas(1, 2, [m.ana.usuarioId, m.bia.usuarioId]));
    const decidido = await pendente(m, '9000.01');
    await ok(aprovar(m, decidido.id, m.ana));

    expect(await comUmBom(m, fora)).toEqual([{ id: fora.id, codigo: 'aprovador_fora_do_nivel' }]);
    const deNovo = await semMudar([decidido], async () => lote(m, m.ana, [decidido, 2]));
    expect(recusadosDe(deNovo)).toEqual([{ id: decidido.id, codigo: 'aprovador_ja_decidiu' }]);
  });

  it('L07: aprovada ou rejeitada, na versão atual → transicao_invalida', async () => {
    const m = await mesa();
    const [aprovada, rejeitada] = [await pendente(m), await pendente(m, '9000.01')];
    await ok(aprovar(m, aprovada.id, m.bia));
    await ok(rejeitar(m, rejeitada.id, m.bia));

    for (const ruim of [aprovada, rejeitada]) {
      expect(await comUmBom(m, ruim, 2)).toEqual([{ id: ruim.id, codigo: 'transicao_invalida' }]);
    }
  });

  it('L08 e L13: versão velha → estado_alterado com a atual, junto ou sozinha (422, não 409)', async () => {
    const m = await mesa([[['ana', 'bia', 'davi'], 2]]);
    const ruim = await pendente(m);
    await ok(aprovar(m, ruim.id, m.bia));
    const recusado = [{ id: ruim.id, codigo: 'estado_alterado', versao: 2 }];

    expect(await comUmBom(m, ruim)).toEqual(recusado);
    expect(recusadosDe(await semMudar([ruim], async () => lote(m, m.ana, [ruim])))).toEqual(recusado);
  });

  it('L09: id que não existe e id de outra empresa saem iguais, sem revelar a versão', async () => {
    const [m, outra] = [await mesa(), await mesa()];
    const [bom, alheia] = [await pendente(m), await pendente(outra)];
    const fantasma = { id: randomUUID() };

    const resposta = await semMudar([bom, alheia], async () =>
      lote(m, m.ana, [alheia, 7], [bom], [fantasma]),
    );

    expect(recusadosDe(resposta)).toEqual([
      { id: alheia.id, codigo: 'nao_encontrado' },
      { id: fantasma.id, codigo: 'nao_encontrado' },
    ]);
  });

  it('L10: todos os recusados, na ordem do corpo, cada um com o seu código', async () => {
    const m = await mesa([[['bia']]]);
    const foraDoNivel = await pendente(m, '9000.00');
    await comNiveis(m, porPessoas(1, 1, [m.ana.usuarioId, m.bia.usuarioId]));
    const [bom, velha] = [await pendente(m, '9000.01'), await pendente(m, '9000.02')];
    const editada = await editado(m, (await pendente(m, '9000.03')).t, m.ana);
    const todos = [foraDoNivel, bom, velha, editada];

    const resposta = await semMudar(todos, async () =>
      lote(m, m.ana, [editada], [bom], [velha, 9], [foraDoNivel]),
    );

    expect(recusadosDe(resposta)).toEqual([
      { id: editada.id, codigo: 'aprovador_e_editor' },
      { id: velha.id, codigo: 'estado_alterado', versao: 1 },
      { id: foraDoNivel.id, codigo: 'aprovador_fora_do_nivel' },
    ]);
  });

  it('L12: a solicitação substituída e a pendente do mesmo título → só a antiga é recusada', async () => {
    const m = await mesa();
    const antiga = await pendente(m);
    const nova = await editado(m, antiga.t, m.bia);

    for (const [versao, recusado] of [
      [2, { id: antiga.id, codigo: 'transicao_invalida' }],
      [1, { id: antiga.id, codigo: 'estado_alterado', versao: 2 }],
    ] as const) {
      const resposta = await semMudar([nova], async () => lote(m, m.ana, [nova], [antiga, versao]));
      expect(recusadosDe(resposta)).toEqual([recusado]);
    }
  });

  it('L20: pendente reaplicada depois que ela abriu a tela → estado_alterado', async () => {
    const m = await mesa();
    const p = await pendente(m);
    tituloDoReaplicar(await reaplicar(m, p, { por: await novaEva(m) }));
    expect(await comUmBom(m, p)).toEqual([{ id: p.id, codigo: 'estado_alterado', versao: 2 }]);
  });
});

/** Um gatilho do teste derruba o UPDATE que abriria este título, como falharia o banco. */
async function comFalhaAoAbrir<T>(tituloId: string, acao: () => Promise<T>): Promise<T> {
  await dono.query(`
    create function teste_falha_ao_abrir() returns trigger language plpgsql as
      $f$ begin raise exception 'falha do teste'; end $f$;
    create trigger zz_teste_falha before update on titulos for each row
      when (new.id = '${tituloId}' and new.status = 'aberto') execute function teste_falha_ao_abrir()`);
  try {
    return await acao();
  } finally {
    await dono.query(`drop trigger zz_teste_falha on titulos; drop function teste_falha_ao_abrir()`);
  }
}

describe('Tudo ou nada (RN-18)', () => {
  it('L18: o banco falha ao abrir o último título → 500 e nenhum aprovado; repetido, passa', async () => {
    const m = await mesa();
    const todos = await variosPendentes(m, 3);
    const itens = todos.map((p): Item => [p]);

    const enviarTodos = async (): Promise<Response> => lote(m, m.ana, ...itens);
    const falhou = await comFalhaAoAbrir(todos[2]?.t.id ?? '', async () => semMudar(todos, enviarTodos));

    expect(falhou.status).toBe(500);
    expect(JSON.stringify(falhou.body)).not.toContain('falha do teste');
    expect(await loteOk(m, m.ana, ...itens)).toHaveLength(3);
  });
});

const itensNovos = (quantos: number): object[] =>
  Array.from({ length: quantos }, () => ({ id: randomUUID(), versao: 1 }));

describe('Corpo e acesso', () => {
  it('L11 e L14: repetido (inclusive em maiúsculas), vazio, 51 itens, campo a mais → 400', async () => {
    const m = await mesa();
    const p = await pendente(m);
    const item = { id: p.id, versao: 1 };
    const corpos: readonly object[] = [
      { itens: [item, item] },
      { itens: [item, { ...item, id: p.id.toUpperCase() }] },
      { itens: [] },
      { itens: itensNovos(51) },
      { itens: [{ ...item, justificativa: 'Tudo certo por aqui' }] },
      { itens: [{ ...item, decisao: 'rejeitar' }] },
      { itens: [{ id: p.id }] },
      { itens: [{ ...item, versao: 0 }] },
      { itens: [item], organizacaoId: m.ref.empresa },
      {},
    ];
    for (const corpo of corpos) {
      const resposta = await semMudar([p], async () => enviar(m, '/aprovacoes/lote', { por: m.ana, corpo }));
      expect(recusaDe(resposta), JSON.stringify(corpo).slice(0, 200)).toMatchObject({
        status: 400,
        codigo: 'validacao',
      });
    }
  });

  it('id em maiúsculas vale; sem titulos.aprovar → 403 sem_permissao', async () => {
    const m = await mesa();
    const p = await pendente(m);
    const operador = await novaPessoa(m, { papel: 'operador' });
    const recusa = await semMudar([p], async () => lote(m, operador, [p]));
    expect(recusaDe(recusa)).toMatchObject({ status: 403, codigo: 'sem_permissao' });

    const resposta = await lote(m, m.ana, [{ id: p.id.toUpperCase() }]);
    expect(lidas(resposta, [[p]])[0]?.status).toBe('aprovada');
  });
});
