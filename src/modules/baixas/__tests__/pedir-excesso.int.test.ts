// S6.4e3 · POST /titulos/:id/baixas/excesso: recusa → pede → outra pessoa aprova → paga, tudo pela rota (D71
// a D77), com o aviso entregue pelo worker. As bordas, as recusas e as corridas são do QA.
import type { Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { inserirRegra, porPessoas } from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { avisosDo, publicar } from '../../aprovacoes/__tests__/apoio-de-avisos-do-excesso.js';
import { historiaDo } from '../../aprovacoes/__tests__/apoio-de-encerramento.js';
import { esvaziarOutbox } from '../../aprovacoes/__tests__/apoio-do-elenco.js';
import {
  encerrarTudo,
  entrar,
  erroDe,
  novaApp,
  type SessaoWeb,
} from '../../auth/__tests__/cenario-de-auth.js';
import { criarMembro } from '../../equipe/__tests__/cenario-de-equipe.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar, manual, parcela } from '../../titulos/__tests__/apoio-de-edicao.js';
import { tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  aprovar as aprovarNaSala,
  type Pedido,
  pedir as pedirNaRota,
  pedirOk as pedirNaSala,
  solicitantesDe,
} from './apoio-do-pedido-de-excesso.js';
import { corpoDe, DIA_11, novaSala, recusaDe, type Sala, semAprovacao, t2 } from './apoio-do-teto.js';
import { gravadoNa, novoTitulo, pagarOk, recusada, type TituloDaCena } from './cenario-da-rota-de-baixas.js';

const app = novaApp();
let sala: Sala;

beforeEach(async () => {
  sala = await novaSala(app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const pedir = async (titulo: TituloDaCena, corpo: object): Promise<Response> =>
  pedirNaRota(sala, { titulo, corpo });
const pedirOk = async (titulo: TituloDaCena, corpo: object, sessao?: SessaoWeb): Promise<Pedido> =>
  pedirNaSala(sala, { titulo, corpo }, sessao);
const aprovar = async (id: string, por: SessaoWeb): Promise<Response> => aprovarNaSala(sala, { id, por });

/** Outra pessoa que paga e edita títulos. */
const outroFinanceiro = async (): Promise<{ readonly usuarioId: string; readonly sessao: SessaoWeb }> => {
  const { usuarioId, email } = await criarMembro(sala.empresa, { papel: 'admin_empresa' });
  return { usuarioId, sessao: await entrar(app, email) };
};

describe('Recusa → pede → outra pessoa aprova → paga', () => {
  it('título não aprovado: decide a regra do total; o worker avisa; o título não muda', async () => {
    const titulo = await t2(sala);
    const corpo = corpoDe(10_000n, 5_000_000n);
    expect(await recusada(sala, { titulo, corpo })).toEqual(
      recusaDe({ limite: 379_999n, informado: 5_000_000n, total: 5_120_000n }),
    );
    await esvaziarOutbox();
    const { nova, solicitacao } = await pedirOk(titulo, corpo);
    expect([nova, solicitacao]).toEqual([
      true,
      {
        id: solicitacao.id,
        parcelaId: titulo.parcelas[0],
        regra: { id: sala.regra.id, nome: solicitacao.regra.nome },
        quantidadeDeNiveis: 1,
        previsto: '0.00',
        limite: '3799.99',
        teto: '50000.00',
        excesso: '46200.01',
        abertaEm: solicitacao.abertaEm,
      },
    ]);
    const { auditorias, eventos } = await historiaDo(solicitacao.id);
    expect([auditorias.length, eventos.length]).toEqual([1, 1]);

    await publicar();
    expect((await avisosDo(solicitacao.id)).map(({ tipo, usuarioId }) => [tipo, usuarioId])).toEqual([
      ['aprovacao_pendente', sala.aprovadora.usuarioId],
    ]);

    // Quem pediu não decide (D73); a aprovadora, sim. A versão do título é a mesma do começo.
    expect((await aprovar(solicitacao.id, sala.sessao)).status).toBe(403);
    statusDe(await aprovar(solicitacao.id, await entrar(app, sala.aprovadora.email)), 200);
    const { titulo: pago } = await pagarOk(sala, titulo, corpo);
    expect(pago.parcelas[0]).toMatchObject({ status: 'liquidada', excesso: { tetoAprovado: '50000.00' } });
  });

  it('D77 c: título aprovado, sem regra para o total → a cópia da aprovação dele', async () => {
    const titulo = await novoTitulo(sala);
    const { solicitacao } = await pedirOk(titulo, corpoDe(100_000n, 6_000n, { dataEfetiva: DIA_11 }));
    expect(solicitacao).toMatchObject({
      previsto: '23.33',
      limite: '43.33',
      teto: '60.00',
      excesso: '16.67',
    });
    const { rows } = await dono.query<{ iguais: boolean }>(
      `select e.regra_id = n.regra_id and e.regra_snapshot = n.regra_snapshot as iguais
         from solicitacoes_aprovacao e join solicitacoes_aprovacao n
           on n.titulo_id = e.titulo_id and n.parcela_id is null where e.id = $1`,
      [solicitacao.id],
    );
    expect(rows).toEqual([{ iguais: true }]);
  });
});

describe('Pedido repetido (D74 c, d, D76 b, D77 b)', () => {
  it('o mesmo teto devolve o atual sem gravar; outro teto o substitui e soma quem pediu', async () => {
    const titulo = await t2(sala);
    const corpo = corpoDe(10_000n, 5_000_000n);
    const primeiro = await pedirOk(titulo, corpo);
    const outro = await outroFinanceiro();
    const antes = await gravadoNa(sala);
    expect(await pedirOk(titulo, corpo, outro.sessao)).toEqual({ ...primeiro, nova: false });
    expect(await gravadoNa(sala)).toEqual(antes);

    const segundo = await pedirOk(titulo, corpoDe(10_000n, 5_000_001n), outro.sessao);
    expect(segundo.nova).toBe(true);
    expect((await historiaDo(primeiro.solicitacao.id)).status).toBe('substituida');
    expect(await solicitantesDe(segundo.solicitacao.id)).toEqual([sala.usuarioId, outro.usuarioId]);
  });

  it('a regra mudou: o mesmo teto substitui', async () => {
    const titulo = await t2(sala);
    const corpo = corpoDe(10_000n, 5_000_000n);
    await pedirOk(titulo, corpo);
    const niveis = [
      porPessoas(1, 1, [sala.aprovadora.usuarioId]),
      porPessoas(2, 1, [(await outroFinanceiro()).usuarioId]),
    ];
    const diretoria = await inserirRegra({ organizacaoId: sala.empresa, valorMinimo: '50000.00', niveis });
    const { nova, solicitacao } = await pedirOk(titulo, corpo);
    expect([nova, solicitacao.regra.id, solicitacao.quantidadeDeNiveis]).toEqual([true, diretoria.id, 2]);
  });

  it('D76 e: parcela trocada na edição → a lista herda quem pediu, e o banco a aceita', async () => {
    const titulo = await semAprovacao(sala, [100_000n]);
    const corpo = corpoDe(100_000n, 5_000_000n);
    await pedirOk(titulo, corpo);
    const outro = await outroFinanceiro();
    const parcelamento = manual(parcela('1000.00', '2026-12-02'));
    const edicao = { id: titulo.tituloId, corpo: { versao: titulo.versao, parcelamento } };
    const editado = tituloDe(statusDe(await editar(app, outro.sessao, edicao), 200));
    const novas = editado.parcelas.filter(({ status }) => status !== 'cancelada').map(({ id }) => id);
    expect(novas).not.toContain(titulo.parcelas[0]);
    const trocado = { ...titulo, versao: editado.versao, parcelas: novas };
    const { solicitacao } = await pedirOk(trocado, corpo, outro.sessao);
    expect(await solicitantesDe(solicitacao.id)).toEqual([sala.usuarioId, outro.usuarioId]);
  });
});

it('a baixa passaria → 422 excesso_desnecessario, mesmo com pedido pendente, sem gravar', async () => {
  const titulo = await t2(sala);
  await pedirOk(titulo, corpoDe(10_000n, 5_000_000n));
  const antes = await gravadoNa(sala);
  const resposta = await pedir(titulo, corpoDe(10_000n, 379_999n));
  expect([resposta.status, erroDe(resposta).codigo]).toEqual([422, 'excesso_desnecessario']);
  expect(await gravadoNa(sala)).toEqual(antes);
});
