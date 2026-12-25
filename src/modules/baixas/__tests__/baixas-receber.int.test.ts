// S6.5 · receber pela rota: cenários 1 a 5, 10 e 20 a 22 do parecer (o 9 está em baixas-encargos-casos; o 19, em
// pedir-excesso-recusas; os demais, em baixas-receber-casos). As datas já passaram no relógio real.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, erroDe, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { ParcelaDaAgendaSchema } from '../../titulos/openapi/titulos.respostas.js';
import { aReceber, SEM_ENCARGOS as ZERO } from './apoio-de-recebimento.js';
import { comprovanteNa } from './apoio-do-comprovante.js';
import { livroGravadoNa } from './apoio-do-livro-gravado.js';
import {
  depoisDe,
  gravadoNa,
  pagar,
  pagarOk,
  recusada,
  registradaDe,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const LIQUIDA = ['baixa.receber', 'parcela.liquidar', 'titulo.liquidar'];

describe('S6.5: receber pela rota', () => {
  it('1: em dia, o valor cheio entra na conta e liquida, sem classificar encargo', async () => {
    const cena = await aReceber(app);
    const recebida = await pagarOk(cena, cena.titulo, { dataEfetiva: '2026-12-14', valorPago: '1000.00' });
    expect(recebida).toMatchObject({
      baixa: { valorPago: '1000.00', principal: '1000.00', ...ZERO },
      titulo: { status: 'liquidado', saldo: '0.00' },
      cadastroAlterado: false,
    });
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      livro: [
        {
          conta: cena.contaId,
          data: '2026-12-14',
          valor: '1000.00',
          tipo: 'recebimento',
          sentido: 'entrada',
        },
      ],
      classificacoes: {},
      parcelas: ['1000.00 liquidada 2'],
      titulos: ['liquidado 2'],
      auditorias: LIQUIDA,
      encargos: [[ZERO, ZERO]],
    });
    expect(await saldoDe(cena.contaId)).toBe('1000.00');
  });

  it('2: com atraso, uma movimentação só, com multa e juros nas categorias de recebimento', async () => {
    const cena = await aReceber(app);
    const encargos = { multa: '20.00', juros: '3.33' };
    await pagarOk(cena, cena.titulo, { dataEfetiva: '2026-12-24', valorPago: '1023.33', ...encargos });
    const informados = { ...ZERO, ...encargos };
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      livro: [{ valor: '1023.33', tipo: 'recebimento', sentido: 'entrada' }],
      alocacoes: [{ principal: '1000.00', ...informados }],
      classificacoes: { multa: 'multa_recebida 20.00', juros: 'juros_recebidos 3.33' },
      parcelas: ['1000.00 liquidada 2'],
      encargos: [[informados, informados]],
    });
    expect(await saldoDe(cena.contaId)).toBe('1023.33');
  });

  it('3 e 4: em duas partes, cada uma com os encargos dela', async () => {
    const cena = await aReceber(app);
    const parte = { dataEfetiva: '2026-12-18', valorPago: '408.53', multa: '8.00', juros: '0.53' };
    const primeira = await pagarOk(cena, cena.titulo, parte);
    expect(primeira.baixa.principal).toBe('400.00');
    expect(primeira.titulo).toMatchObject({
      status: 'aberto',
      saldo: '600.00',
      parcelas: [{ status: 'parcial' }],
    });

    const resto = { dataEfetiva: '2026-12-24', valorPago: '614.00', multa: '12.00', juros: '2.00' };
    const segunda = await pagarOk(cena, depoisDe(cena.titulo, primeira), resto);
    expect(segunda.baixa.principal).toBe('600.00');
    expect(segunda.titulo).toMatchObject({ status: 'liquidado', parcelas: [{ status: 'liquidada' }] });
    expect(await saldoDe(cena.contaId)).toBe('1022.53');
  });

  it('5: desconto da regra vira desconto concedido e só o recebido entra na conta', async () => {
    const cena = await aReceber(app, { parcelas: [{ descontoValor: '50.00', descontoAte: '2026-12-10' }] });
    await pagarOk(cena, cena.titulo, { dataEfetiva: '2026-12-10', valorPago: '950.00', desconto: '50.00' });
    const comDesconto = { ...ZERO, desconto: '50.00' };
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      livro: [{ valor: '950.00' }],
      alocacoes: [{ principal: '1000.00', ...comDesconto }],
      classificacoes: { desconto: 'desconto_concedido 50.00' },
      titulos: ['liquidado 2'],
      encargos: [[comDesconto, comDesconto]],
    });
    expect(await saldoDe(cena.contaId)).toBe('950.00');
  });

  it('10: acima do saldo → 422 baixa_acima_do_saldo, sem gravar nada', async () => {
    const cena = await aReceber(app);
    const corpo = { dataEfetiva: '2026-12-14', valorPago: '1010.00' };
    expect(await recusada(cena, { titulo: cena.titulo, corpo })).toEqual({
      status: 422,
      codigo: 'baixa_acima_do_saldo',
      detalhes: { saldo: '1000.00' },
    });
  });

  it('20: a chave repetida, com comprovante, devolve a mesma baixa e soma uma vez', async () => {
    const cena = await aReceber(app);
    const chave = novaChave('baixas');
    const comprovanteArquivoId = await comprovanteNa(cena);
    const corpo = { dataEfetiva: '2026-12-14', valorPago: '1000.00', comprovanteArquivoId };
    const alvo = { titulo: cena.titulo, corpo };
    const primeira = registradaDe(await pagar(cena, alvo, { chave }));
    expect(primeira.titulo.anexos).toMatchObject([
      { tipo: 'comprovante', movimentacaoId: primeira.baixa.id, arquivo: { id: comprovanteArquivoId } },
    ]);
    const gravado = await gravadoNa(cena);
    await vencerReserva(chave);
    expect(registradaDe(await pagar(cena, alvo, { chave })).baixa).toEqual(primeira.baixa);
    expect(await gravadoNa(cena)).toEqual(gravado);
    expect(await saldoDe(cena.contaId)).toBe('1000.00');
  });

  it('21: duas de R$ 600,00 ao mesmo tempo: uma entra, a outra é 409 estado_alterado', async () => {
    const cena = await aReceber(app);
    const alvo = { titulo: cena.titulo, corpo: { dataEfetiva: '2026-12-14', valorPago: '600.00' } };
    const respostas = await Promise.all([pagar(cena, alvo), pagar(cena, alvo)]);
    expect(respostas.map(({ status }) => status).sort()).toEqual([201, 409]);
    const recusas = respostas.filter(({ status }) => status === 409).map((r) => erroDe(r).codigo);
    expect(recusas).toEqual(['estado_alterado']);
    expect(await saldoDe(cena.contaId)).toBe('600.00');
  });

  it('22: a agenda oferece baixar na parcela a receber', async () => {
    const cena = await aReceber(app);
    const resposta = await request(app).get('/api/v1/parcelas').set('Cookie', `sid=${cena.sessao.sid}`);
    const { dados } = z.object({ dados: z.array(ParcelaDaAgendaSchema) }).parse(resposta.body);
    expect(dados.map(({ id, acoesPermitidas }) => [id, acoesPermitidas])).toEqual([
      [cena.titulo.parcelas[0], ['agendar', 'baixar']],
    ]);
  });
});
