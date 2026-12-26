// S6.4b · POST /titulos/:id/baixas: cenários B1 a B9 do finance-analyst (datas em cenario-da-rota-de-baixas.ts),
// auditoria e repetição da chave.
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  cenaDePagamento,
  classificacoesDe,
  comParcelaCancelada,
  depoisDe,
  gravadoNa,
  movimentacoesNa,
  novaConta,
  novoTitulo,
  pagar,
  PARCELA_T,
  pagarOk,
  recusada,
  type Registrada,
  registradaDe,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const INTEGRAL = { valorPago: '1000.00' };
const PARCIAL = { valorPago: '400.00' };
const ATRASADA = { dataEfetiva: '2026-12-11', valorPago: '1023.33', multa: '20.00', juros: '3.33' };

/** Status do título e, por parcela, o baixado e o status. */
const situacao = ({ titulo }: Registrada): unknown => [
  titulo.status,
  ...titulo.parcelas.map((p) => `${p.valorBaixado} ${p.status}`),
];

describe('RN-13: pagar', () => {
  it('B1: integral no vencimento → liquida, sem classificação; versão +1', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const registrada = await pagarOk(cena, titulo, INTEGRAL);
    expect(registrada.baixa).toEqual({
      id: registrada.baixa.id,
      parcelaId: titulo.parcelas[0],
      contaId: cena.contaId,
      dataEfetiva: '2026-12-01',
      valorPago: '1000.00',
      principal: '1000.00',
      multa: '0.00',
      juros: '0.00',
      desconto: '0.00',
    });
    expect(situacao(registrada)).toEqual(['liquidado', '1000.00 liquidada']);
    expect(registrada.titulo).toMatchObject({ versao: titulo.versao + 1, saldo: '0.00' });
    expect(await saldoDe(cena.contaId)).toBe('9000.00');
    expect(await classificacoesDe(registrada.baixa.id)).toEqual({});
    const { rows } = await dono.query(
      `select tipo, sentido, origem, descricao, criado_por from movimentacoes where id = $1`,
      [registrada.baixa.id],
    );
    const { usuarioId: criado_por } = cena;
    expect(rows).toEqual([
      { tipo: 'pagamento', sentido: 'saida', origem: 'manual', descricao: 'Aluguel', criado_por },
    ]);
  });

  it('B2 e B3: parcial e depois o resto com encargos', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const primeira = await pagarOk(cena, titulo, { ...PARCIAL, descricao: 'Entrada' });
    expect(situacao(primeira)).toEqual(['aberto', '400.00 parcial']);
    expect(primeira.titulo.versao).toBe(titulo.versao + 1);
    expect(await saldoDe(cena.contaId)).toBe('9600.00');

    const resto = { dataEfetiva: '2026-12-11', valorPago: '614.00', multa: '12.00', juros: '2.00' };
    const segunda = await pagarOk(cena, depoisDe(titulo, primeira), resto);
    expect(situacao(segunda)).toEqual(['liquidado', '1000.00 liquidada']);
    expect(await saldoDe(cena.contaId)).toBe('8986.00');
    expect(await classificacoesDe(segunda.baixa.id)).toEqual({ multa_paga: '12.00', juros_pagos: '2.00' });
  });

  it('B4: integral com multa e juros do atraso', async () => {
    const cena = await cenaDePagamento();
    const registrada = await pagarOk(cena, await novoTitulo(cena), ATRASADA);
    expect(situacao(registrada)).toEqual(['liquidado', '1000.00 liquidada']);
    expect(registrada.baixa).toMatchObject({ principal: '1000.00', multa: '20.00', juros: '3.33' });
    expect(await saldoDe(cena.contaId)).toBe('8976.67');
    expect(await classificacoesDe(registrada.baixa.id)).toEqual({ multa_paga: '20.00', juros_pagos: '3.33' });
  });

  it('B5: com o desconto do prazo', async () => {
    const cena = await cenaDePagamento();
    const parcelas = [{ ...PARCELA_T, descontoValor: '50.00', descontoAte: '2026-11-25' }];
    const corpo = { dataEfetiva: '2026-11-25', valorPago: '950.00', desconto: '50.00' };
    const registrada = await pagarOk(cena, await novoTitulo(cena, { parcelas }), corpo);
    expect(situacao(registrada)).toEqual(['liquidado', '1000.00 liquidada']);
    expect(await saldoDe(cena.contaId)).toBe('9050.00');
    expect(await classificacoesDe(registrada.baixa.id)).toEqual({ desconto_obtido: '50.00' });
  });

  it('B6 e RN-18: multa, juros e desconto; o ajuste fica na auditoria, sugerido × informado', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const { baixa, ...resto } = await pagarOk(cena, titulo, {
      ...ATRASADA,
      valorPago: '1013.33',
      desconto: '10.00',
    });
    expect(situacao({ baixa, ...resto })).toEqual(['liquidado', '1000.00 liquidada']);
    expect(await saldoDe(cena.contaId)).toBe('8986.67');
    expect(await classificacoesDe(baixa.id)).toEqual({
      multa_paga: '20.00',
      juros_pagos: '3.33',
      desconto_obtido: '10.00',
    });
    const { rows } = await dono.query(
      `select usuario_id, entidade_tipo, antes, depois from auditoria_logs
        where organizacao_id = $1 and acao = 'baixa.pagar' and entidade_id = $2`,
      [cena.empresa, baixa.id],
    );
    expect(rows).toEqual([
      {
        usuario_id: cena.usuarioId,
        entidade_tipo: 'baixa',
        antes: null,
        depois: {
          tituloId: titulo.tituloId,
          parcelaId: titulo.parcelas[0],
          contaId: cena.contaId,
          dataEfetiva: '2026-12-11',
          aprovadoEm: '2026-12-05T12:00:00.000Z',
          cadastroAlterado: false,
          valorPago: '1013.33',
          principal: '1000.00',
          encargosSugeridos: { multa: '20.00', juros: '3.33', desconto: '0.00' },
          encargosInformados: { multa: '20.00', juros: '3.33', desconto: '10.00' },
          valorDaMovimentacao: '1013.33',
          quantidadeDeParcelas: 1,
        },
      },
    ]);
  });

  it('B7 e B8: três parcelas; o título só liquida na última, com a auditoria de cada mudança', async () => {
    const cena = await cenaDePagamento();
    const parcelas = [PARCELA_T, PARCELA_T, PARCELA_T];
    let titulo = await novoTitulo(cena, { total: '3000.00', parcelas });
    const vistos: unknown[] = [];
    for (const parcelaId of titulo.parcelas) {
      const registrada = await pagarOk(cena, titulo, { ...INTEGRAL, parcelaId });
      vistos.push([registrada.titulo.status, await saldoDe(cena.contaId)]);
      titulo = depoisDe(titulo, registrada);
    }
    expect(vistos).toEqual([
      ['aberto', '9000.00'],
      ['aberto', '8000.00'],
      ['liquidado', '7000.00'],
    ]);
    expect(titulo.versao).toBe(5);
    const { rows } = await dono.query<{ acao: string; total: number }>(
      `select acao, count(*)::int as total from auditoria_logs
        where organizacao_id = $1 and acao in ('baixa.pagar', 'parcela.liquidar', 'titulo.liquidar')
        group by acao order by acao`,
      [cena.empresa],
    );
    expect(rows.map(({ acao, total }) => [acao, total])).toEqual([
      ['baixa.pagar', 3],
      ['parcela.liquidar', 3],
      ['titulo.liquidar', 1],
    ]);
  });

  it('a última parcela viva liquida o título com outra cancelada', async () => {
    const cena = await cenaDePagamento();
    const titulo = await comParcelaCancelada(cena);
    const parcelaId = titulo.parcelas[1];
    const { titulo: depois } = await pagarOk(cena, titulo, { ...INTEGRAL, parcelaId });
    expect(depois).toMatchObject({ status: 'liquidado', versao: titulo.versao + 1, saldo: '0.00' });
  });

  it('B9 e D74 g: a conta pode ficar negativa', async () => {
    const cena = await cenaDePagamento();
    const contaId = await novaConta(cena.empresa, '500.00');
    await pagarOk(cena, await novoTitulo(cena), { ...INTEGRAL, contaId });
    expect(await saldoDe(contaId)).toBe('-500.00');
  });

  it('data efetiva: hoje, igual ao corte da conta e anterior a uma baixa já feita', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena, { aprovado: false });
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const noDia = await pagarOk(cena, titulo, { valorPago: '1.00', dataEfetiva: hoje });
    await pagarOk(cena, depoisDe(titulo, noDia), { valorPago: '1.00', dataEfetiva: '2026-01-01' });
    expect(await saldoDe(cena.contaId)).toBe('9998.00');
  });
});

describe('repetir a chave nunca paga duas vezes', () => {
  it('pela chave da requisição: a mesma resposta; com outro corpo, 409', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const chave = novaChave('baixas');
    const primeira = await pagar(cena, { titulo, corpo: PARCIAL }, { chave });
    const repetida = await pagar(cena, { titulo, corpo: PARCIAL }, { chave });
    expect(repetida.headers['idempotent-replayed']).toBe('true');
    expect(registradaDe(repetida)).toEqual(registradaDe(primeira));
    const outra = { titulo, corpo: { valorPago: '400.01' } };
    expect(await recusada(cena, outra, { chave })).toMatchObject({
      status: 409,
      codigo: 'idempotencia_conflito',
    });
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
  });

  it('pela chave do livro, com a da requisição vencida: 201 com a baixa gravada e o título de agora', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const chave = novaChave('baixas');
    const parcial = {
      dataEfetiva: '2026-12-11',
      valorPago: '409.00',
      multa: '8.00',
      juros: '1.33',
      desconto: '0.33',
    };
    const primeira = registradaDe(await pagar(cena, { titulo, corpo: parcial }, { chave }));
    const segunda = await pagarOk(cena, depoisDe(titulo, primeira), { valorPago: '100.00' });
    await vencerReserva(chave);
    const antes = await gravadoNa(cena);

    const repetida = await pagar(cena, { titulo, corpo: parcial }, { chave });

    expect(repetida.headers['idempotent-replayed']).toBeUndefined();
    expect(registradaDe(repetida)).toEqual({ ...primeira, titulo: segunda.titulo });
    expect(await gravadoNa(cena)).toEqual(antes);
  });

  it('pela chave do livro, depois de liquidar: 201, e não transicao_invalida', async () => {
    const cena = await cenaDePagamento();
    const titulo = await novoTitulo(cena);
    const chave = novaChave('baixas');
    const primeira = registradaDe(await pagar(cena, { titulo, corpo: INTEGRAL }, { chave }));
    await vencerReserva(chave);
    const repetida = await pagar(cena, { titulo, corpo: INTEGRAL }, { chave });
    expect(registradaDe(repetida)).toEqual(primeira);
    expect(await movimentacoesNa(cena.empresa)).toBe(1);
  });

  it('pela chave do livro, com outro conteúdo ou em outro título: 409 e nada muda', async () => {
    const cena = await cenaDePagamento();
    const parcelas = [PARCELA_T, PARCELA_T];
    const titulo = await novoTitulo(cena, { total: '2000.00', parcelas });
    const outro = await novoTitulo(cena);
    const chave = novaChave('baixas');
    await pagar(cena, { titulo, corpo: ATRASADA }, { chave });
    const contaId = await novaConta(cena.empresa, '0.00');
    const [parcelaId, outraParcela] = titulo.parcelas;
    const diferentes = [
      { titulo, corpo: { ...ATRASADA, parcelaId: outraParcela } },
      { titulo, corpo: { ...ATRASADA, contaId } },
      { titulo, corpo: { ...ATRASADA, dataEfetiva: '2026-12-10' } },
      { titulo, corpo: { ...ATRASADA, valorPago: '1023.32' } },
      { titulo, corpo: { ...ATRASADA, multa: '3.33', juros: '20.00' } },
      { titulo, corpo: { ...ATRASADA, desconto: '0.01' } },
      { titulo, corpo: { ...ATRASADA, descricao: 'Outra' } },
      { titulo: outro, corpo: ATRASADA },
      // A parcela que pagou, mas na URL de outro título.
      { titulo: outro, corpo: { ...ATRASADA, parcelaId } },
    ];
    for (const alvo of diferentes) {
      await vencerReserva(chave);
      expect(await recusada(cena, alvo, { chave })).toMatchObject({
        status: 409,
        codigo: 'idempotencia_conflito',
      });
    }
  });
});
