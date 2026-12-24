// S6.4b · QA: o que fica no banco depois de cada tipo de baixa, a sequência longa na mesma parcela e a falha no
// meio da gravação.
import { afterAll, describe, expect, it } from 'vitest';
import { Dinheiro } from '../../../domain/valores/dinheiro.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import { comGatilho, type GatilhoDeTeste, livroGravadoNa, reservasDa } from './apoio-do-livro-gravado.js';
import {
  cenaDePagamento,
  depoisDe,
  movimentacoesNa,
  novoTitulo,
  pagar,
  PARCELA_T,
  pagarOk,
  recusada,
  registradaDe,
} from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP): cada app abre o próprio pool, e o Postgres tem 100 conexões. */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const reais = (centavos: bigint): string => Dinheiro.deCentavos(centavos).paraDecimal();

interface Encargos {
  readonly multa: string;
  readonly juros: string;
  readonly desconto: string;
}
const encargos = (multa: string, juros: string, desconto: string): Encargos => ({ multa, juros, desconto });
const NENHUM = encargos('0.00', '0.00', '0.00');

interface TipoDeBaixa {
  readonly caso: string;
  readonly data: string;
  readonly pago: string;
  readonly informados: Encargos;
  readonly principal: string;
  readonly sugeridos: Encargos;
  readonly classificacoes: object;
  readonly conta: string;
  readonly quita: boolean;
}

/** R$ 1.000,00 para 01/12/2026, multa 2%, juros 1% ao mês e R$ 50,00 de desconto até 25/11/2026. */
const TIPOS: readonly TipoDeBaixa[] = [
  {
    caso: 'integral em dia',
    data: '2026-12-01',
    pago: '1000.00',
    informados: NENHUM,
    principal: '1000.00',
    sugeridos: NENHUM,
    classificacoes: {},
    conta: '9000.00',
    quita: true,
  },
  {
    caso: 'um centavo',
    data: '2026-12-01',
    pago: '0.01',
    informados: NENHUM,
    principal: '0.01',
    sugeridos: NENHUM,
    classificacoes: {},
    conta: '9999.99',
    quita: false,
  },
  {
    caso: 'só multa, com juros sugeridos',
    data: '2026-12-11',
    pago: '1020.00',
    informados: encargos('20.00', '0.00', '0.00'),
    principal: '1000.00',
    sugeridos: encargos('20.00', '3.33', '0.00'),
    classificacoes: { multa: 'multa_paga 20.00' },
    conta: '8980.00',
    quita: true,
  },
  {
    caso: 'só juros, parcial com resto de centavo',
    data: '2026-12-11',
    pago: '334.44',
    informados: encargos('0.00', '1.11', '0.00'),
    principal: '333.33',
    sugeridos: encargos('6.67', '1.11', '0.00'),
    classificacoes: { juros: 'juros_pagos 1.11' },
    conta: '9665.56',
    quita: false,
  },
  {
    caso: 'desconto menor que o sugerido, no último dia',
    data: '2026-11-25',
    pago: '970.00',
    informados: encargos('0.00', '0.00', '30.00'),
    principal: '1000.00',
    sugeridos: encargos('0.00', '0.00', '50.00'),
    classificacoes: { desconto: 'desconto_obtido 30.00' },
    conta: '9030.00',
    quita: true,
  },
  {
    caso: 'desconto negociado depois do prazo, em parcial',
    data: '2026-11-26',
    pago: '450.00',
    informados: encargos('0.00', '0.00', '50.00'),
    principal: '500.00',
    sugeridos: NENHUM,
    classificacoes: { desconto: 'desconto_obtido 50.00' },
    conta: '9550.00',
    quita: false,
  },
  {
    caso: 'os três ajustados',
    data: '2026-12-11',
    pago: '1019.00',
    informados: encargos('15.01', '4.02', '0.03'),
    principal: '1000.00',
    sugeridos: encargos('20.00', '3.33', '0.00'),
    classificacoes: {
      multa: 'multa_paga 15.01',
      juros: 'juros_pagos 4.02',
      desconto: 'desconto_obtido 0.03',
    },
    conta: '8981.00',
    quita: true,
  },
];

describe('RN-13 e RN-18: o banco depois de cada baixa', () => {
  it.each(TIPOS)('$caso', async (tipo) => {
    const cena = await cenaDePagamento({}, app);
    const parcelas = [{ ...PARCELA_T, descontoValor: '50.00', descontoAte: '2026-11-25' }];
    const titulo = await novoTitulo(cena, { parcelas });
    const { data, pago: valor, informados, principal, quita } = tipo;
    await pagarOk(cena, titulo, { dataEfetiva: data, valorPago: valor, ...informados });
    expect(await livroGravadoNa(cena.empresa)).toEqual({
      livro: [{ conta: cena.contaId, data, valor, tipo: 'pagamento', sentido: 'saida' }],
      alocacoes: [{ parcela: titulo.parcelas[0], principal, ...informados }],
      classificacoes: tipo.classificacoes,
      parcelas: [`${principal} ${quita ? 'liquidada' : 'parcial'} 2`],
      titulos: [`${quita ? 'liquidado' : 'aberto'} ${String(titulo.versao + 1)}`],
      contas: [tipo.conta],
      auditorias: quita
        ? ['baixa.pagar', 'parcela.liquidar', 'titulo.liquidar']
        : ['baixa.pagar', 'parcela.baixar_parcial'],
      encargos: [[tipo.sugeridos, informados]],
    });
  });
});

describe('RN-13: muitas baixas na mesma parcela', () => {
  it('oito, com encargos, desconto e restos de um centavo, fecham em zero exato', async () => {
    const cena = await cenaDePagamento({}, app);
    let titulo = await novoTitulo(cena);
    // principal, multa, juros e desconto, em centavos; os principais somam 100.000.
    const baixas: readonly (readonly [bigint, bigint, bigint, bigint])[] = [
      [33_333n, 667n, 222n, 100n],
      [33_333n, 667n, 222n, 100n],
      [10_001n, 200n, 67n, 1n],
      [1n, 0n, 0n, 0n],
      [12_345n, 0n, 0n, 5000n],
      [10_985n, 1n, 0n, 0n],
      [1n, 0n, 0n, 0n],
      [1n, 0n, 0n, 0n],
    ];
    const vistos: unknown[] = [];
    const esperados: unknown[] = [];
    let [falta, conta] = [100_000n, 1_000_000n];
    for (const [principal, multa, juros, desconto] of baixas) {
      const pago = principal + multa + juros - desconto;
      const extras = { multa: reais(multa), juros: reais(juros), desconto: reais(desconto) };
      const corpo = { dataEfetiva: '2026-12-21', valorPago: reais(pago), ...extras };
      const registrada = await pagarOk(cena, titulo, corpo);
      titulo = depoisDe(titulo, registrada);
      [falta, conta] = [falta - principal, conta - pago];
      const { status, saldo } = registrada.titulo;
      vistos.push([status, saldo, await saldoDe(cena.contaId)]);
      esperados.push([falta === 0n ? 'liquidado' : 'aberto', reais(falta), reais(conta)]);
    }
    expect(vistos).toEqual(esperados);
    expect(vistos.at(-1)).toEqual(['liquidado', '0.00', '9031.55']);
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      parcelas: ['1000.00 liquidada 9'],
      titulos: ['liquidado 10'],
    });
  });

  it('no último centavo: dois são recusados, um quita', async () => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const quase = depoisDe(titulo, await pagarOk(cena, titulo, { valorPago: '999.99' }));
    expect(await recusada(cena, { titulo: quase, corpo: { valorPago: '0.02' } })).toEqual({
      status: 422,
      codigo: 'baixa_acima_do_saldo',
      detalhes: { saldo: '0.01' },
    });
    expect((await pagarOk(cena, quase, { valorPago: '0.01' })).titulo.status).toBe('liquidado');
  });
});

const FALHA = `raise exception 'falha do teste'`;

describe('RN-18: falha no meio → 500, nada gravado, chave livre e a nova tentativa paga uma vez', () => {
  it.each<[string, GatilhoDeTeste]>([
    ['ao classificar', { evento: 'before insert on movimentacao_classificacoes', corpo: FALHA }],
    ['ao subir a versão do título', { evento: 'before update on titulos', corpo: FALHA }],
    ['na auditoria', { evento: 'before insert on auditoria_logs', corpo: FALHA }],
    [
      'na conferência adiada: valor_baixado um centavo abaixo do livro',
      { evento: 'before update on parcelas', corpo: 'new.valor_baixado := new.valor_baixado - 0.01' },
    ],
    ['no próprio COMMIT', { evento: 'after insert on movimentacoes', adiado: true, corpo: FALHA }],
  ])('%s', async (_caso, gatilho) => {
    const cena = await cenaDePagamento({}, app);
    const titulo = await novoTitulo(cena);
    const corpo = { dataEfetiva: '2026-12-11', valorPago: '403.33', multa: '2.00', juros: '1.33' };
    const chave = novaChave('baixas');
    const recusa = await comGatilho(cena.empresa, gatilho, async () =>
      recusada(cena, { titulo, corpo }, { chave }),
    );
    expect(recusa).toEqual({ status: 500, codigo: 'erro_interno', detalhes: {} });
    expect(await reservasDa(chave)).toBe(0);

    registradaDe(await pagar(cena, { titulo, corpo }, { chave }));

    expect(await movimentacoesNa(cena.empresa)).toBe(1);
    expect(await livroGravadoNa(cena.empresa)).toMatchObject({
      parcelas: ['400.00 parcial 2'],
      contas: ['9596.67'],
    });
  });
});
