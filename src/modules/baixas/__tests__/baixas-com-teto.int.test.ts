// S6.4e2 · a baixa usa o teto de multa e juros aprovado para a parcela e encerra o pedido ao liquidar (D72 a,
// D74 e, D77 h). O pedido entra por SQL, na sessão de quem pede: a rota de pedir tem os próprios testes.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { aprovarPor } from '../../../infra/db/__tests__/cena-de-excesso.js';
import { sessaoDe } from '../../../infra/db/__tests__/cena-de-aprovacao.js';
import {
  criarMembro,
  inserirExcesso,
  inserirRegra,
  porPessoas,
  type RegraDoCenario,
  ultimaSolicitacao,
} from '../../../infra/db/__tests__/cenario-de-aprovacoes.js';
import { comoApp, dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { assinar, encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { statusDe } from '../../titulos/__tests__/apoio-de-corridas.js';
import { editar, manual, parcela } from '../../titulos/__tests__/apoio-de-edicao.js';
import { tituloDe } from '../../titulos/__tests__/cenario-de-titulos.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  novoTitulo,
  pagarOk,
  recusada,
  ROTA,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';

let cena: CenaDePagamento;
let aprovadora: string;
let regra: RegraDoCenario;

beforeAll(async () => {
  cena = await cenaDePagamento();
  const { empresa: organizacaoId } = cena;
  await assinar({ organizacaoId }, { modulos: ['aprovacoes'] });
  aprovadora = await criarMembro(organizacaoId);
  const niveis = [porPessoas(1, 1, [aprovadora])];
  regra = await inserirRegra({ organizacaoId, valorMinimo: '5000.00', niveis });
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Quem paga pede o teto para a primeira parcela. */
async function pedir({ tituloId, parcelas }: TituloDaCena, teto: string): Promise<string> {
  const { empresa: organizacaoId, usuarioId } = cena;
  const numero = ((await ultimaSolicitacao(tituloId))?.numero ?? 0) + 1;
  const daParcela = { organizacaoId, tituloId, parcelaId: parcelas[0] ?? '', regra, numero };
  return comoApp(sessaoDe({ organizacaoId }, usuarioId), async (x) =>
    inserirExcesso({ ...daParcela, teto, solicitantes: [usuarioId] }, x),
  );
}

async function comTeto(titulo: TituloDaCena, teto: string): Promise<string> {
  const solicitacaoId = await pedir(titulo, teto);
  await aprovarPor({ organizacaoId: cena.empresa, solicitacaoId }, aprovadora);
  return solicitacaoId;
}

/** O status do pedido e quantas auditorias `aprovacao.cancelar` de quem paga ele tem. */
async function pedidoAgora(id: string): Promise<unknown> {
  const { rows } = await dono.query<{ status: string; canceladas: number }>(
    `select s.status, (select count(*)::int from auditoria_logs a
                        where a.entidade_id = s.id and a.acao = 'aprovacao.cancelar'
                          and a.usuario_id = $2) as canceladas
       from solicitacoes_aprovacao s where s.id = $1`,
    [id, cena.usuarioId],
  );
  return rows[0];
}

/** T1 do parecer, em 11/12: previsto de R$ 23,33 e limite de R$ 43,33. */
const quitar = (valorPago: string, multa: string): object => ({
  dataEfetiva: '2026-12-11',
  valorPago,
  multa,
});

const doTitulo = (limite: string, informado: string, excesso: string): object => ({
  status: 422,
  codigo: 'baixa_acima_do_aprovado',
  detalhes: { limite, informado, excesso },
});

describe('Baixa com o teto aprovado (S6.4e2)', () => {
  it('pendente não libera; aprovado, paga até o teto e o título mostra os dois', async () => {
    const titulo = await novoTitulo(cena);
    const solicitacaoId = await pedir(titulo, '60.00');
    expect(await recusada(cena, { titulo, corpo: quitar('1060.00', '60.00') })).toEqual(
      doTitulo('43.33', '60.00', '16.67'),
    );
    await aprovarPor({ organizacaoId: cena.empresa, solicitacaoId }, aprovadora);
    expect(await recusada(cena, { titulo, corpo: quitar('1060.01', '60.01') })).toEqual(
      doTitulo('60.00', '60.01', '0.01'),
    );
    const { titulo: pago } = await pagarOk(cena, titulo, quitar('1060.00', '60.00'));
    expect(pago.status).toBe('liquidado');
    expect(pago.parcelas[0]?.excesso).toEqual({ tetoAprovado: '60.00', pendente: null });
  });

  it('a baixa parcial mantém o pedido; liquidar o cancela na mesma transação', async () => {
    const titulo = await novoTitulo(cena);
    const id = await pedir(titulo, '60.00');
    const parcial = await pagarOk(cena, titulo, { valorPago: '400.00' });
    expect(parcial.titulo.parcelas[0]?.excesso).toEqual({
      tetoAprovado: null,
      pendente: { solicitacaoId: id, teto: '60.00' },
    });
    expect(await pedidoAgora(id)).toEqual({ status: 'pendente', canceladas: 0 });
    const { titulo: pago } = await pagarOk(cena, depoisDe(titulo, parcial), { valorPago: '600.00' });
    expect(pago.status).toBe('liquidado');
    expect(pago.parcelas[0]?.excesso).toEqual({ tetoAprovado: null, pendente: null });
    expect(await pedidoAgora(id)).toEqual({ status: 'cancelada', canceladas: 1 });
  });

  it('D77 h: a parcela liquidada no teto não ocupa o limite da outra, mas entra no total', async () => {
    const metade = { valor: '600.00', vencimento: '2026-12-01' };
    const parcelas = [metade, metade];
    const titulo = await novoTitulo(cena, { total: '1200.00', parcelas, aprovado: false });
    await comTeto(titulo, '50000.00');
    const primeira = await pagarOk(cena, titulo, { valorPago: '50600.00', multa: '50000.00' });
    expect(primeira.titulo.aprovadoEm).toBeNull();
    const depois = depoisDe(titulo, primeira);
    const segunda = { parcelaId: titulo.parcelas[1] };
    const acima = { ...segunda, valorPago: '4400.00', multa: '3800.00' };
    expect(await recusada(cena, { titulo: depois, corpo: acima })).toEqual({
      status: 422,
      codigo: 'encargos_exigem_aprovacao',
      detalhes: {
        limite: '3799.99',
        informado: '3800.00',
        excesso: '0.01',
        totalComEncargos: '55000.00',
      },
    });
    await pagarOk(cena, depois, { ...segunda, valorPago: '4399.99', multa: '3799.99' });
  });

  it('teto derrubado não vale, e o histórico diz quando caiu', async () => {
    const parcelas = [{ valor: '1000.00', vencimento: '2026-12-01' }];
    const titulo = await novoTitulo(cena, { parcelas, aprovado: false });
    await comTeto(titulo, '50000.00');
    const parcelamento = manual(parcela('1000.00', '2026-12-02', titulo.parcelas[0]));
    const edicao = { id: titulo.tituloId, corpo: { versao: titulo.versao, parcelamento } };
    const { versao } = tituloDe(statusDe(await editar(cena.app, cena.sessao, edicao), 200));
    const corpo = { valorPago: '51000.00', multa: '50000.00' };
    expect(await recusada(cena, { titulo: { ...titulo, versao }, corpo })).toMatchObject({
      detalhes: { limite: '3999.99' },
    });
    const resposta = await request(cena.app)
      .get(`${ROTA}/${titulo.tituloId}/aprovacoes`)
      .set('Cookie', `sid=${cena.sessao.sid}`);
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
    const Historico = z.object({
      dados: z.array(z.object({ excesso: z.object({ tetoDerrubadoEm: z.iso.datetime() }) })).length(1),
    });
    expect(Historico.safeParse(resposta.body).success, JSON.stringify(resposta.body)).toBe(true);
  });
});
