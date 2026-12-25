// S6.5 · QA: quem recebe, isolamento, comprovante, repetição da chave, aprovações e o saldo da conta que paga e
// recebe.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp, type SessaoWeb } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { arquivoNa } from '../../titulos/__tests__/apoio-de-documentos.js';
import { ParcelaDaAgendaSchema } from '../../titulos/openapi/titulos.respostas.js';
import { aReceber, tituloAReceber } from './apoio-de-recebimento.js';
import {
  anexoDo,
  comprovanteNa,
  comprovar,
  FANTASMA,
  resultado,
  tirar,
  vinculosDe,
} from './apoio-do-comprovante.js';
import { gravadoComPedidos, novoMembro, pedidoRecusado, pedirOk } from './apoio-do-pedido-de-excesso.js';
import { corpoDe, novaSala, recusaDe, semAprovacao } from './apoio-do-teto.js';
import {
  type CenaDePagamento,
  depoisDe,
  gravadoNa,
  movimentacoesNa,
  novoTitulo,
  pagar,
  pagarOk,
  recusada,
  registradaDe,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool, e o Postgres tem 100 conexões. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const INTEGRAL = { valorPago: '1000.00', dataEfetiva: '2026-12-14' };
const CONFLITO = { status: 409, codigo: 'idempotencia_conflito' };

/** As ações de cada parcela na agenda de quem está na sessão. */
async function acoesNaAgenda(sessao: SessaoWeb): Promise<unknown> {
  const resposta = await request(app).get('/api/v1/parcelas').set('Cookie', `sid=${sessao.sid}`);
  const { dados } = z.object({ dados: z.array(ParcelaDaAgendaSchema) }).parse(resposta.body);
  return dados.map(({ acoesPermitidas }) => acoesPermitidas);
}

describe('quem recebe', () => {
  it('sem baixas.registrar ou sem titulos.ver → 403; com as duas, recebe', async () => {
    const cena = await aReceber(app);
    const alvo = { titulo: cena.titulo, corpo: INTEGRAL };
    for (const falta of ['baixas.registrar', 'titulos.ver'] as const) {
      const { sessao } = await novoMembro(cena, { papel: 'financeiro', negadas: [falta] });
      expect(await recusada(cena, alvo, { sessao })).toMatchObject({ status: 403, codigo: 'sem_permissao' });
    }
    const { sessao } = await novoMembro(cena, { papel: 'financeiro' });
    registradaDe(await pagar(cena, alvo, { sessao }));
  });

  it('a agenda só oferece baixar a quem tem baixas.registrar', async () => {
    const cena = await aReceber(app);
    const { sessao } = await novoMembro(cena, { papel: 'financeiro', negadas: ['baixas.registrar'] });
    expect(await acoesNaAgenda(sessao)).toEqual([['agendar']]);
    expect(await acoesNaAgenda(cena.sessao)).toEqual([['agendar', 'baixar']]);
  });

  it('título e parcela de outra empresa → 404, e a conta → 422; nenhuma das duas muda', async () => {
    const [cena, outra] = [await aReceber(app), await aReceber(app)];
    const antes = await gravadoNa(outra);
    const naoEncontrado = { status: 404, codigo: 'nao_encontrado' };
    expect(await recusada(cena, { titulo: outra.titulo, corpo: INTEGRAL })).toMatchObject(naoEncontrado);
    const comParcela = { ...INTEGRAL, parcelaId: outra.titulo.parcelas[0] };
    expect(await recusada(cena, { titulo: cena.titulo, corpo: comParcela })).toMatchObject(naoEncontrado);
    const comConta = { ...INTEGRAL, contaId: outra.contaId };
    expect(await recusada(cena, { titulo: cena.titulo, corpo: comConta })).toMatchObject({
      status: 422,
      codigo: 'conta_inexistente',
    });
    expect(await gravadoNa(outra)).toEqual(antes);
  });
});

describe('comprovante do recebimento', () => {
  it('ao receber, inválido: a baixa inteira é recusada', async () => {
    const cena = await aReceber(app);
    const { empresa, titulo } = cena;
    const casos: readonly (readonly [string, string])[] = [
      [FANTASMA, 'arquivo_inexistente'],
      [await arquivoNa(empresa, { categoria: 'anexo_baixa', confirmado: false }), 'arquivo_nao_confirmado'],
      [await arquivoNa(empresa), 'arquivo_de_outra_categoria'],
    ];
    for (const [comprovanteArquivoId, codigo] of casos) {
      const corpo = { ...INTEGRAL, comprovanteArquivoId };
      expect(await recusada(cena, { titulo, corpo })).toMatchObject({ status: 422, codigo });
    }
  });

  it('depois de receber: anexa e tira, sem mexer no dinheiro', async () => {
    const cena = await aReceber(app);
    const { tituloId } = cena.titulo;
    const { baixa } = await pagarOk(cena, cena.titulo, INTEGRAL);
    const arquivoId = await comprovanteNa(cena);
    const comprovante = { arquivoId, movimentacaoId: baixa.id };
    expect(resultado(await comprovar(cena, tituloId, comprovante))).toBe('201');
    expect(await vinculosDe(tituloId)).toMatchObject([{ arquivo: arquivoId, baixa: baixa.id, ativo: true }]);
    const anexoId = await anexoDo(tituloId, arquivoId);
    expect(resultado(await tirar(cena, tituloId, { anexoId }))).toBe('200');
    expect(await vinculosDe(tituloId)).toMatchObject([{ arquivo: arquivoId, baixa: baixa.id, ativo: false }]);
    expect([await movimentacoesNa(cena.empresa), await saldoDe(cena.contaId)]).toEqual([1, '1000.00']);
  });
});

describe('RN-18: a mesma chave', () => {
  it('com outro conteúdo → 409, com a reserva e depois dela', async () => {
    const cena = await aReceber(app);
    const { titulo } = cena;
    const chave = novaChave('baixas');
    registradaDe(await pagar(cena, { titulo, corpo: { ...INTEGRAL, valorPago: '400.00' } }, { chave }));
    const outro = { titulo, corpo: { ...INTEGRAL, valorPago: '400.01' } };
    expect(await recusada(cena, outro, { chave })).toMatchObject(CONFLITO);
    await vencerReserva(chave);
    expect(await recusada(cena, outro, { chave })).toMatchObject(CONFLITO);
    expect(await saldoDe(cena.contaId)).toBe('400.00');
  });

  it('usada ao pagar e depois ao receber → 409; o título a receber não muda', async () => {
    const cena = await aReceber(app);
    const chave = novaChave('baixas');
    registradaDe(await pagar(cena, { titulo: await novoTitulo(cena), corpo: INTEGRAL }, { chave }));
    const alvo = { titulo: cena.titulo, corpo: INTEGRAL };
    expect(await recusada(cena, alvo, { chave })).toMatchObject(CONFLITO);
    await vencerReserva(chave);
    expect(await recusada(cena, alvo, { chave })).toMatchObject(CONFLITO);
    expect(await saldoDe(cena.contaId)).toBe('-1000.00');
    await pagarOk(cena, cena.titulo, INTEGRAL);
    expect(await saldoDe(cena.contaId)).toBe('0.00');
  });
});

describe('módulo de aprovações, com uma regra que alcança o valor', () => {
  it('o mesmo encargo: ao receber, passa sem abrir pedido; ao pagar, é recusado e pode ser pedido', async () => {
    const sala = await novaSala(app);
    const corpo = corpoDe(100_000n, 500_000n, { dataEfetiva: '2026-12-01' });
    const { baixa } = await pagarOk(sala, await tituloAReceber(sala), corpo);
    expect(baixa).toMatchObject({ principal: '1000.00', multa: '2500.00', juros: '2500.00' });
    expect(await gravadoComPedidos(sala)).toMatchObject([{ livro: 1 }, { solicitacoes: null, decisoes: 0 }]);

    const aPagar = await semAprovacao(sala, [100_000n]);
    const recusa = recusaDe({ limite: 399_999n, informado: 500_000n, total: 600_000n });
    expect(await recusada(sala, { titulo: aPagar, corpo })).toEqual(recusa);
    expect((await pedirOk(sala, { titulo: aPagar, corpo })).solicitacao.teto).toBe('5000.00');
    expect(await saldoDe(sala.contaId)).toBe('16000.00');
  });

  it('título aprovado a pagar segue com o limite, e o a receber não abre pedido', async () => {
    const sala = await novaSala(app);
    const corpo = corpoDe(100_000n, 5_001n, { dataEfetiva: '2026-12-01' });
    const recusa = recusaDe({ limite: 2_000n, informado: 5_001n });
    expect(await recusada(sala, { titulo: await novoTitulo(sala), corpo })).toEqual(recusa);
    const titulo = await tituloAReceber(sala);
    expect(await pedidoRecusado(sala, { titulo, corpo })).toMatchObject({
      status: 422,
      codigo: 'titulo_nao_e_a_pagar',
    });
  });
});

/** Saldo inicial mais as entradas menos as saídas do livro. */
async function saldoPeloLivro({ contaId }: CenaDePagamento): Promise<string> {
  const { rows } = await dono.query<{ saldo: string }>(
    `select (c.saldo_inicial + coalesce(sum(case m.sentido when 'entrada' then m.valor else -m.valor end), 0))::text
              as saldo
       from contas_financeiras c left join movimentacoes m on m.conta_id = c.id
      where c.id = $1 group by c.id`,
    [contaId],
  );
  return rows[0]?.saldo ?? '';
}

describe('RN-04: a conta que paga e recebe', () => {
  it('o saldo é a soma do livro, em sequência e ao mesmo tempo', async () => {
    const cena = await aReceber(app, { saldoDaConta: '100.00', parcelas: [{}, {}] });
    const aPagar = await novoTitulo(cena);
    const recebida = await pagarOk(cena, cena.titulo, { ...INTEGRAL, valorPago: '1000.50', juros: '0.50' });
    const paga = await pagarOk(cena, aPagar, { ...INTEGRAL, valorPago: '300.17' });
    expect(await saldoDe(cena.contaId)).toBe('800.33');
    expect(await saldoPeloLivro(cena)).toBe('800.33');

    const receber = depoisDe(cena.titulo, recebida);
    const respostas = await Promise.all([
      pagar(cena, { titulo: receber, corpo: { ...INTEGRAL, parcelaId: receber.parcelas[1] } }),
      pagar(cena, { titulo: depoisDe(aPagar, paga), corpo: { ...INTEGRAL, valorPago: '699.83' } }),
    ]);
    expect(respostas.map(({ status }) => status)).toEqual([201, 201]);
    expect(await saldoDe(cena.contaId)).toBe('1100.50');
    expect(await saldoPeloLivro(cena)).toBe('1100.50');
  });
});
