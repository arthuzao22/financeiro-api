// S6.4d1 (QA) · POST /aprovacoes/lote com pedidos de excesso de multa e juros (RN-08, RN-18, D65 c, D73, D74):
// junto com aprovação de título, dois do mesmo título, e tudo ou nada quando um é recusado.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { porPessoas, type RegraDoCenario } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { auditoriasCompletas } from '../../titulos/__tests__/apoio-de-edicao-com-alcada.js';
import { gravadoDo } from '../../titulos/__tests__/apoio-de-edicao.js';
import type { Titulo } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  aprovar,
  type EmDecisao,
  type Mesa,
  mesaNa,
  ok,
  pendente,
  type Pessoa,
  tituloAgora,
} from './apoio-de-decisoes.js';
import {
  deDuasParcelas,
  jaAprovado,
  nuncaAprovado,
  pedirExcesso,
  regraDoExcesso,
  valorNovo,
} from './apoio-de-excesso.js';
import { lote, loteOk, recusadosDe, semMudar } from './apoio-de-lote.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Um app no arquivo todo. Quem envia os lotes é Ana. */
const app = novaApp();
let m: Mesa;
let regra: RegraDoCenario;

beforeAll(async () => {
  m = await mesaNa(app);
  regra = await regraDoExcesso(
    m,
    porPessoas(
      1,
      1,
      [m.ana, m.bia, m.davi].map((p) => p.usuarioId),
    ),
  );
});

async function excessoDe(t: Titulo, por: readonly Pessoa[], parcela = 0): Promise<EmDecisao> {
  return { t, id: await pedirExcesso(m, t, { regra, por, parcela }) };
}

/** Os excessos das duas parcelas de um título, cada um com quem o pediu. */
async function doisDoMesmo(daPrimeira: Pessoa, daSegunda: Pessoa): Promise<[EmDecisao, EmDecisao]> {
  const t = await deDuasParcelas(m, valorNovo(1000), valorNovo(2000));
  return [await excessoDe(t, [daPrimeira]), await excessoDe(t, [daSegunda], 1)];
}

const ultimaAuditoria = async ({ t }: EmDecisao): Promise<{ acao?: string; transacao?: string }> => {
  const ultima = (await auditoriasCompletas(t.id)).at(-1);
  return ultima === undefined ? {} : { acao: ultima.acao, transacao: ultima.transacao };
};

describe('Lote aceito', () => {
  it('título e excessos juntos: só o título aprovado muda, tudo num COMMIT só', async () => {
    const doTitulo = await pendente(m, valorNovo(9000));
    const [a, b] = [
      await excessoDe(await nuncaAprovado(m), [m.bia]),
      await excessoDe(await jaAprovado(m), [m.bia]),
    ];
    const antes = [await gravadoDo(a.t.id), await gravadoDo(b.t.id)];

    const dados = await loteOk(m, m.ana, [a], [doTitulo], [b]);

    expect(dados.map((s) => [s.motivo, s.status, s.titulo.status, s.excesso?.excesso])).toEqual([
      ['excesso_na_baixa', 'aprovada', 'aberto', '16.67'],
      ['criacao', 'aprovada', 'aberto', undefined],
      ['excesso_na_baixa', 'aprovada', 'aberto', '16.67'],
    ]);
    expect(await tituloAgora(m, doTitulo.t.id)).toMatchObject({ status: 'aberto', versao: 2 });
    expect([await gravadoDo(a.t.id), await gravadoDo(b.t.id)]).toEqual(antes);
    const ultimas = [await ultimaAuditoria(a), await ultimaAuditoria(doTitulo), await ultimaAuditoria(b)];
    expect(ultimas.map((r) => r.acao)).toEqual(['aprovacao.aprovar', 'titulo.aprovar', 'aprovacao.aprovar']);
    expect(new Set(ultimas.map((r) => r.transacao)).size).toBe(1);
  });

  it('dois excessos do mesmo título: os dois aprovados, cada um da sua parcela, e o título igual', async () => {
    const [a, b] = await doisDoMesmo(m.bia, m.davi);
    const antes = await gravadoDo(a.t.id);

    const dados = await loteOk(m, m.ana, [b], [a]);

    expect(dados.map((s) => [s.status, s.titulo.id, s.excesso?.parcela.numero])).toEqual([
      ['aprovada', a.t.id, 2],
      ['aprovada', a.t.id, 1],
    ]);
    expect(await gravadoDo(a.t.id)).toEqual(antes);
  });
});

describe('Um item recusado não grava nenhum', () => {
  it('Ana pediu um dos dois do mesmo título → aprovador_e_solicitante; o outro e o título ficam', async () => {
    const [bom, dela] = await doisDoMesmo(m.bia, m.ana);
    const doTitulo = await pendente(m, valorNovo(9000));

    const resposta = await semMudar([bom, doTitulo], async () => lote(m, m.ana, [bom], [dela], [doTitulo]));

    expect(recusadosDe(resposta)).toEqual([{ id: dela.id, codigo: 'aprovador_e_solicitante' }]);
    await loteOk(m, m.ana, [bom], [doTitulo]);
    await ok(aprovar(m, dela.id, m.bia));
  });

  it('versão velha, já decidido e de outra empresa: todos os códigos, na ordem do corpo', async () => {
    const outra = await mesaNa(app);
    const daOutra = await nuncaAprovado(outra);
    const regraDela = await regraDoExcesso(outra, porPessoas(1, 1, [outra.ana.usuarioId]));
    const alheio = {
      t: daOutra,
      id: await pedirExcesso(outra, daOutra, { regra: regraDela, por: [outra.bia] }),
    };
    const [bom, velho] = await doisDoMesmo(m.bia, m.bia);
    const decidido = await excessoDe(await nuncaAprovado(m), [m.bia]);
    await ok(aprovar(m, decidido.id, m.davi));
    const fantasma = { id: randomUUID() };

    const resposta = await semMudar([bom, decidido, alheio], async () =>
      lote(m, m.ana, [decidido, 2], [velho, 9], [alheio], [bom], [fantasma]),
    );

    expect(recusadosDe(resposta)).toEqual([
      { id: decidido.id, codigo: 'transicao_invalida' },
      { id: velho.id, codigo: 'estado_alterado', versao: 1 },
      { id: alheio.id, codigo: 'nao_encontrado' },
      { id: fantasma.id, codigo: 'nao_encontrado' },
    ]);
  });
});
