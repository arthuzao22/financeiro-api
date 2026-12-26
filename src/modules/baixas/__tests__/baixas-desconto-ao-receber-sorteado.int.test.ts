// S6.F5 (D89) · prévia e baixa concordam no centavo: títulos a receber sorteados, com e sem baixa parcial antes.
// O maior desconto sem justificativa é refeito aqui, em centavos, sem usar a produção: vale o da parcela se a
// baixa quita tudo de uma vez até o prazo; senão, zero.
import { afterAll, beforeEach, expect, it } from 'vitest';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { auditadasEm } from './apoio-da-baixa-multipla.js';
import { baixarComo, preverOk } from './apoio-da-previa.js';
import { reais } from './apoio-do-teto.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  depoisDe,
  novoTitulo,
  pagarOk,
  recusada,
  registradaDe,
  type TituloDaCena,
} from './cenario-da-rota-de-baixas.js';
import { type Sorteio, sorteioDe } from './conta-do-limite.js';

const app = novaApp();
/** Espaçadas: sementes vizinhas começam com o mesmo valor. */
const SEMENTES = Array.from({ length: 16 }, (_, i) => 101 + i * 1_000_003);
let sala: CenaDePagamento;

/** Uma empresa por semente: as escritas por minuto têm limite. */
beforeEach(async () => {
  sala = await cenaDePagamento({}, app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const emDezembro = (dia: number): string => `2026-12-${String(dia).padStart(2, '0')}`;

interface Caso {
  readonly valor: bigint;
  readonly desconto: bigint;
  readonly prazo: number;
  /** Já recebido antes; zero = nada. */
  readonly antes: bigint;
  readonly principal: bigint;
  readonly dia: number;
}

/** Vence em 14/12/2026, segunda. A data cai perto do prazo ou depois do vencimento, com multa e juros. */
function sortear(sorteio: Sorteio): Caso {
  const valor = BigInt(sorteio.entre(20_000, 300_000));
  const desconto = BigInt(sorteio.entre(1, 9_000));
  const prazo = sorteio.entre(3, 14);
  const antes = sorteio.chance(20) ? BigInt(sorteio.entre(1, 5_000)) : 0n;
  const saldo = valor - antes;
  const principal = sorteio.um([saldo, saldo, saldo - 1n]);
  const dia = sorteio.um([prazo - 1, prazo, prazo, prazo + 1, 17]);
  return { valor, desconto, prazo, antes, principal, dia };
}

async function tituloDo({ valor, desconto, prazo, antes }: Caso): Promise<TituloDaCena> {
  const parcela = {
    valor: reais(valor),
    vencimento: emDezembro(14),
    multaPct: '2',
    jurosMesPct: '1',
    descontoValor: reais(desconto),
    descontoAte: emDezembro(prazo),
  };
  const comum = { tipo: 'receber', aprovado: false, total: reais(valor) } as const;
  const titulo = await novoTitulo(sala, { ...comum, parcelas: [parcela] });
  if (antes === 0n) return titulo;
  const parcial = { dataEfetiva: emDezembro(1), valorPago: reais(antes) };
  return depoisDe(titulo, await pagarOk(sala, titulo, parcial));
}

const maximoDo = ({ valor, desconto, prazo, antes, principal, dia }: Caso): bigint =>
  antes === 0n && principal === valor && dia <= prazo ? desconto : 0n;

it('o sorteio passa por todos os casos', () => {
  const casos = SEMENTES.map((semente) => sortear(sorteioDe(semente)));
  const quantos = (tem: (caso: Caso) => boolean): number => casos.filter(tem).length;
  expect(quantos((caso) => maximoDo(caso) > 0n)).toBeGreaterThanOrEqual(3);
  expect(quantos(({ antes }) => antes > 0n)).toBeGreaterThanOrEqual(2);
  expect(quantos(({ valor, antes, principal }) => principal < valor - antes)).toBeGreaterThanOrEqual(2);
  expect(quantos(({ dia, prazo }) => dia === prazo + 1)).toBeGreaterThanOrEqual(1);
  expect(quantos(({ dia }) => dia === 17)).toBeGreaterThanOrEqual(1);
  expect(new Set(casos.map(({ valor }) => valor / 50_000n)).size).toBeGreaterThanOrEqual(4);
});

it.each(SEMENTES)('semente %i: um centavo acima da prévia exige; o da prévia passa', async (semente) => {
  const caso = sortear(sorteioDe(semente));
  const titulo = await tituloDo(caso);
  const dataEfetiva = emDezembro(caso.dia);
  const previa = await preverOk(sala, titulo, { dataEfetiva, principal: reais(caso.principal) });
  const maximo = maximoDo(caso);
  const contexto = JSON.stringify({ ...previa, caso: Object.values(caso).map(String) });
  expect([previa.descontoSemJustificativa, previa.desconto], contexto).toEqual([
    reais(maximo),
    reais(maximo),
  ]);

  const pago = BigInt(previa.valorPago.replace('.', ''));
  const informado = reais(maximo + 1n);
  const { multa, juros } = previa;
  const corpo = { dataEfetiva, valorPago: reais(pago - 1n), multa, juros, desconto: informado };
  expect(await recusada(sala, { titulo, corpo }), contexto).toMatchObject({
    codigo: 'justificativa_obrigatoria',
    detalhes: { sugerido: previa.descontoSemJustificativa, informado },
  });

  const { baixa } = registradaDe(await baixarComo(sala, titulo, previa));
  expect(baixa.principal).toBe(reais(caso.principal));
  expect((await auditadasEm(baixa.id))[0]).not.toHaveProperty('justificativa');
});
