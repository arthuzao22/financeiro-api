// S6.4e3 (QA) · os valores do pedido com baixa parcial de verdade (P1 a P6 do parecer), o mesmo teto depois de
// pagar parte, os níveis corrigidos e o ciclo completo em dois níveis (D74, D76 b, D77), pela rota.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { alterar } from '../../aprovacoes/__tests__/apoio-de-regras.js';
import { historiaDo } from '../../aprovacoes/__tests__/apoio-de-encerramento.js';
import { encerrarTudo, entrar, novaApp, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { gravadoDo } from '../../titulos/__tests__/apoio-de-edicao.js';
import {
  aprovadoPelaRota,
  aprovar,
  desativarRegra,
  DESNECESSARIO,
  novoMembro,
  type Pedido,
  pedidoRecusado,
  pedirOk,
  regraPara,
} from './apoio-do-pedido-de-excesso.js';
import {
  corpoDe,
  DIA_11,
  DIA_21,
  novaSala,
  pagarNa,
  recusaDe,
  type Sala,
  semAprovacao,
  t2,
} from './apoio-do-teto.js';
import { gravadoNa, recusada, type TituloDaCena } from './cenario-da-rota-de-baixas.js';

const app = novaApp();
let sala: Sala;
let daAprovadora: SessaoWeb;

beforeEach(async () => {
  sala = await novaSala(app);
  daAprovadora = await entrar(app, sala.aprovadora.email);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const NO_DIA_11 = { dataEfetiva: DIA_11 };
const NO_DIA_21 = { dataEfetiva: DIA_21 };

/** T1: 100000 aprovado pela rota, por uma regra até 499999. */
async function t1(): Promise<TituloDaCena> {
  await regraPara(sala, [sala.aprovadora], { nome: 'Supervisor', valorMinimo: null, valorMaximo: '4999.99' });
  return aprovadoPelaRota(sala, { valores: [100_000n], por: daAprovadora });
}

/** [previsto, limite, teto, excesso]. */
const valoresDo = ({ solicitacao: s }: Pedido): string[] => [s.previsto, s.limite, s.teto, s.excesso];

async function comTetoDe6000(titulo: TituloDaCena): Promise<void> {
  const { solicitacao } = await pedirOk(sala, { titulo, corpo: corpoDe(100_000n, 6_000n, NO_DIA_11) });
  statusDe(await aprovar(sala, { id: solicitacao.id, por: daAprovadora }), 200);
}

describe('previsto / limite / teto / excesso', () => {
  it('P1 e P3: sem teto, o limite da D69; com teto, o limite é ele', async () => {
    const titulo = await t1();
    const alvo = { titulo, corpo: corpoDe(100_000n, 6_000n, NO_DIA_11) };
    expect(valoresDo(await pedirOk(sala, alvo))).toEqual(['23.33', '43.33', '60.00', '16.67']);
    await comTetoDe6000(titulo);
    expect(await pedidoRecusado(sala, alvo)).toMatchObject(DESNECESSARIO);

    const maior = { titulo, corpo: corpoDe(100_000n, 7_000n, NO_DIA_11) };
    expect(valoresDo(await pedirOk(sala, maior))).toEqual(['23.33', '60.00', '70.00', '10.00']);
  });

  it('P2: a baixa parcial anterior entra no teto; o mesmo pedido, feito antes dela, é o que volta', async () => {
    const titulo = await t1();
    const antes = await pedirOk(sala, { titulo, corpo: corpoDe(100_000n, 6_000n, NO_DIA_11) });
    const parcial = await pagarNa(sala, titulo, corpoDe(40_000n, 1_700n, NO_DIA_11));
    const gravado = await gravadoNa(sala);

    const resto = { titulo: parcial, corpo: corpoDe(60_000n, 4_300n, NO_DIA_11) };
    expect(await pedirOk(sala, resto)).toEqual({ ...antes, nova: false });
    expect(await gravadoNa(sala)).toEqual(gravado);

    const maior = { titulo: parcial, corpo: corpoDe(60_000n, 4_301n, NO_DIA_11) };
    const outro = await pedirOk(sala, maior);
    expect([outro.nova, valoresDo(outro)]).toEqual([true, ['23.33', '43.33', '60.01', '16.68']]);
  });

  it('P2: o primeiro pedido depois da baixa parcial', async () => {
    const parcial = await pagarNa(sala, await t1(), corpoDe(40_000n, 1_700n, NO_DIA_11));
    const pedido = await pedirOk(sala, { titulo: parcial, corpo: corpoDe(60_000n, 4_300n, NO_DIA_11) });
    expect(valoresDo(pedido)).toEqual(['23.33', '43.33', '60.00', '16.67']);
  });

  it('P4: teto todo usado: o previsto da própria baixa passa; um centavo a mais, pede', async () => {
    const titulo = await t1();
    await comTetoDe6000(titulo);
    const parcial = await pagarNa(sala, titulo, corpoDe(40_000n, 6_000n, NO_DIA_11));

    const noPrevisto = { titulo: parcial, corpo: corpoDe(60_000n, 1_600n, NO_DIA_21) };
    expect(await pedidoRecusado(sala, noPrevisto)).toMatchObject(DESNECESSARIO);
    const acima = { titulo: parcial, corpo: corpoDe(60_000n, 1_601n, NO_DIA_21) };
    expect(valoresDo(await pedirOk(sala, acima))).toEqual(['25.33', '60.00', '76.01', '16.01']);
  });

  it('P6: título não aprovado com o previsto acima do limite da faixa', async () => {
    const titulo = await semAprovacao(sala, [499_000n], { multaPct: '2' });
    const pedido = await pedirOk(sala, { titulo, corpo: corpoDe(499_000n, 9_980n, NO_DIA_11) });
    expect(valoresDo(pedido)).toEqual(['99.80', '9.99', '99.80', '89.81']);
  });

  it('não aprovado: sem encargo e no último centavo da faixa → desnecessário; o seguinte, pede', async () => {
    const titulo = await t2(sala);
    for (const encargos of [0n, 379_999n]) {
      const alvo = { titulo, corpo: corpoDe(10_000n, encargos) };
      expect(await pedidoRecusado(sala, alvo)).toMatchObject(DESNECESSARIO);
    }
    const pedido = await pedirOk(sala, { titulo, corpo: corpoDe(10_000n, 380_000n) });
    expect(valoresDo(pedido)).toEqual(['0.00', '3799.99', '3800.00', '0.01']);
  });
});

/** Troca a R1 por uma de dois níveis: a aprovadora e, depois, outra pessoa. */
async function doisNiveis(): Promise<{ readonly regraId: string; readonly segundo: SessaoWeb }> {
  await desativarRegra(sala.regra);
  const segundo = await novoMembro(sala);
  const regra = await regraPara(sala, [sala.aprovadora, segundo], { nome: 'Alçada', valorMinimo: '5000.00' });
  return { regraId: regra.id, segundo: segundo.sessao };
}

describe('Dois níveis', () => {
  it('D76 b: níveis corrigidos na mesma regra: o mesmo teto substitui, e a aprovação dada se perde', async () => {
    const { regraId } = await doisNiveis();
    const alvo = { titulo: await t2(sala), corpo: corpoDe(10_000n, 5_000_000n) };
    const antes = await pedirOk(sala, alvo);
    statusDe(await aprovar(sala, { id: antes.solicitacao.id, por: daAprovadora }), 200);
    expect(await pedirOk(sala, alvo)).toEqual({ ...antes, nova: false });

    const novo = await novoMembro(sala);
    const niveis = [sala.aprovadora, novo].map(({ usuarioId }) => ({
      aprovacoesMinimas: 1,
      usuarioIds: [usuarioId],
    }));
    statusDe(await alterar(sala, { id: regraId, corpo: { versao: 1, niveis } }), 200);
    const { nova, solicitacao } = await pedirOk(sala, alvo);

    expect([nova, solicitacao.regra.id]).toEqual([true, regraId]);
    expect((await historiaDo(antes.solicitacao.id)).status).toBe('substituida');
    const { id } = solicitacao;
    expect((await aprovar(sala, { id, por: novo.sessao })).status).toBe(403);
    statusDe(await aprovar(sala, { id, por: daAprovadora }), 200);
    statusDe(await aprovar(sala, { id, por: novo.sessao, versao: 2 }), 200);
    expect((await historiaDo(id)).status).toBe('aprovada');
  });

  it('recusa → pede → nível 1 → ainda recusa → nível 2 → paga; o título só muda ao pagar', async () => {
    const { regraId, segundo } = await doisNiveis();
    const alvo = { titulo: await t2(sala), corpo: corpoDe(10_000n, 5_000_000n) };
    const recusa = recusaDe({ limite: 379_999n, informado: 5_000_000n, total: 5_120_000n });
    const { tituloId } = alvo.titulo;
    const antes = await gravadoDo(tituloId);
    expect(await recusada(sala, alvo)).toEqual(recusa);
    const { solicitacao } = await pedirOk(sala, alvo);
    const { id } = solicitacao;
    expect([solicitacao.regra.id, solicitacao.quantidadeDeNiveis]).toEqual([regraId, 2]);
    expect(await recusada(sala, alvo)).toEqual(recusa);
    statusDe(await aprovar(sala, { id, por: daAprovadora }), 200);
    expect(await recusada(sala, alvo)).toEqual(recusa);
    statusDe(await aprovar(sala, { id, por: segundo, versao: 2 }), 200);
    expect(await gravadoDo(tituloId)).toEqual(antes);

    await pagarNa(sala, alvo.titulo, alvo.corpo);

    expect((await historiaDo(id)).status).toBe('aprovada');
  });
});

describe('RN-18: o que fica registrado', () => {
  it('abrir e substituir: auditoria com os valores e evento com quem pediu', async () => {
    const titulo = await t2(sala);
    const primeiro = await pedirOk(sala, { titulo, corpo: corpoDe(10_000n, 5_000_000n) });
    const outra = await novoMembro(sala);
    const segundo = await pedirOk(sala, { titulo, corpo: corpoDe(10_000n, 5_000_001n) }, outra.sessao);

    const doPrimeiro = await historiaDo(primeiro.solicitacao.id);
    expect(doPrimeiro.auditorias.map(({ acao, por }) => [acao, por])).toEqual([
      ['aprovacao.abrir', sala.usuarioId],
      ['aprovacao.substituir', outra.usuarioId],
    ]);
    const aberta = (autorId: string): object => ({
      tipo: 'aprovacao.aberta',
      payload: { motivo: 'excesso_na_baixa', autorId },
    });
    expect(doPrimeiro.eventos[0]).toEqual(aberta(sala.usuarioId));
    const doSegundo = await historiaDo(segundo.solicitacao.id);
    expect(doSegundo.eventos).toEqual([aberta(outra.usuarioId)]);
    // Substituir e abrir são uma transação só.
    expect(doSegundo.auditorias[0]?.transacao).toBe(doPrimeiro.auditorias[1]?.transacao);

    const { rows } = await dono.query('select depois from auditoria_logs where entidade_id = $1', [
      segundo.solicitacao.id,
    ]);
    const { regra, previsto, limite, teto, excesso, parcelaId } = segundo.solicitacao;
    const doPedido = { previsto, limite, teto, excesso, parcelaId, tituloId: titulo.tituloId, numero: 2 };
    const depois = { ...doPedido, motivo: 'excesso_na_baixa', regraId: regra.id, regraNome: regra.nome };
    expect(rows).toEqual([{ depois }]);
  });
});
