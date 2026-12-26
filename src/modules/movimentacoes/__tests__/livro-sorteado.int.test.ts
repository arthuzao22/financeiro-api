// S6.9 (QA) · o livro inteiro sorteado pela rota, com semente fixa, em três contas: o extrato, os saldos, a lista e o
// `saldo_atual` contam a mesma história (D85 d, e). E as somas que não cabem em numeric(15,2).
import { afterAll, describe, expect, it } from 'vitest';
import { comoDonoEmTransacao, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { classificado, lancar as gravarNoLivro } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import {
  ajuste,
  type Cena,
  lancarOk,
  novaCena,
  transferirOk,
} from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { livroDa } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { baixarOk } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { tituloAReceber } from '../../baixas/__tests__/apoio-de-recebimento.js';
import { centavosEm, estornarOk, incoerenciasNa } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import { reais } from '../../baixas/__tests__/apoio-do-teto.js';
import { novaConta, novoTitulo, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { type Sorteio, sorteioDe } from '../../baixas/__tests__/conta-do-limite.js';
import { extratoDe, type Linha, linhasDe, paginaDe, saldosDe } from './apoio-das-consultas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const ANO = ['2026-01-01', '2026-12-31'] as const;

const centavosDe = (valor: string): bigint => BigInt(valor.replace('.', ''));

interface Rodada {
  readonly cena: Cena;
  readonly contas: readonly [string, string, string];
  readonly sorteio: Sorteio;
  /** As que ainda podem ser estornadas. */
  readonly vivas: string[];
}

/** Um dia de 01 a 20/12: os estornos vêm depois. */
const diaDe = ({ sorteio }: Rodada): string => `2026-12-${String(sorteio.entre(1, 20)).padStart(2, '0')}`;
const valorDe = ({ sorteio }: Rodada, ate = 300_000): bigint => BigInt(sorteio.entre(1, ate));

type Passo = (rodada: Rodada) => Promise<void>;

const avulsa =
  (corpoDe: (cena: Cena) => object): Passo =>
  async (rodada) => {
    const { cena, contas, sorteio, vivas } = rodada;
    const base = { contaId: sorteio.um(contas), valor: reais(valorDe(rodada)), dataEfetiva: diaDe(rodada) };
    vivas.push((await lancarOk(cena, { ...corpoDe(cena), ...base })).id);
  };

const transferir: Passo = async (rodada) => {
  const [contaOrigemId, contaDestinoId] = rodada.sorteio.embaralhar(rodada.contas);
  const corpo = { contaOrigemId, contaDestinoId, valor: reais(valorDe(rodada)), dataEfetiva: diaDe(rodada) };
  rodada.vivas.push((await transferirOk(rodada.cena, corpo)).entrada.id);
};

const baixar =
  (tipo: 'pagar' | 'receber'): Passo =>
  async (rodada) => {
    const { cena, contas, sorteio, vivas } = rodada;
    const titulo = tipo === 'pagar' ? await novoTitulo(cena) : await tituloAReceber(cena);
    const contaId = sorteio.um(contas);
    // Sem multa na conta: só o principal, em qualquer dia.
    const corpo = { valorPago: reais(valorDe(rodada, 100_000)), dataEfetiva: diaDe(rodada) };
    vivas.push((await pagarOk({ ...cena, contaId }, titulo, corpo)).baixa.id);
  };

const baixarVarias: Passo = async (rodada) => {
  const { cena, contas, sorteio, vivas } = rodada;
  const titulos = [await novoTitulo(cena), await novoTitulo(cena)];
  const itens = titulos.map((titulo) => pagando(titulo, 0, [valorDe(rodada, 100_000)]));
  const naConta = { ...cena, contaId: sorteio.um(contas) };
  vivas.push((await baixarOk(naConta, itens, { dataEfetiva: diaDe(rodada) })).baixa.id);
};

const PASSOS: readonly Passo[] = [
  avulsa(() => ({})),
  avulsa(() => ({ tipo: 'rendimento' })),
  avulsa((cena) => ajuste(cena)),
  avulsa((cena) => ajuste(cena, { sentido: 'entrada' })),
  transferir,
  baixar('pagar'),
  baixar('receber'),
  baixarVarias,
];

/** Cada passo duas vezes, em ordem sorteada, e nove estornos: 25 escritas (o limite é 30 por minuto). */
async function rodar(semente: number): Promise<Rodada> {
  const cena = await novaCena(app);
  const contas = [cena.contaId, cena.outraContaId, await novaConta(cena.empresa, '-12.34')] as const;
  const rodada: Rodada = { cena, contas, sorteio: sorteioDe(semente), vivas: [] };
  const { sorteio, vivas } = rodada;
  for (const passo of sorteio.embaralhar([...PASSOS, ...PASSOS])) await passo(rodada);
  for (const id of sorteio.embaralhar(vivas).slice(0, 9)) {
    await estornarOk(cena, id, { dataEfetiva: `2026-12-${String(sorteio.entre(20, 25))}` });
  }
  return rodada;
}

/** Todas as linhas, em páginas pequenas. */
async function lerTudo(cena: Cena, consulta: object): Promise<Linha[]> {
  const linhas: Linha[] = [];
  let cursor: string | null = null;
  do {
    const pagina = await paginaDe(cena, { ...consulta, limite: 7, ...(cursor !== null && { cursor }) });
    linhas.push(...pagina.dados);
    cursor = pagina.meta.proximoCursor;
  } while (cursor !== null && linhas.length < 500);
  return linhas;
}

/** Os dias do extrato, refeitos das linhas da lista. */
function diasDasLinhas(linhas: readonly Linha[], saldoInicial: bigint): object[] {
  const datas = [...new Set(linhas.map(({ dataEfetiva }) => dataEfetiva))].sort();
  let saldo = saldoInicial;
  return datas.map((data) => {
    const doDia = linhas.filter(({ dataEfetiva }) => dataEfetiva === data);
    const somar = (lado: Linha['sentido']): bigint =>
      doDia
        .filter(({ sentido }) => sentido === lado)
        .reduce((total, { valor }) => total + centavosDe(valor), 0n);
    const [entradas, saidas] = [somar('entrada'), somar('saida')];
    saldo += entradas - saidas;
    const quantidade = doDia.length;
    return { data, entradas: reais(entradas), saidas: reais(saidas), quantidade, saldo: reais(saldo) };
  });
}

describe('RN-01, RN-04: todos os tipos em três contas', () => {
  it.each([691, 692, 693])(
    'semente %i: extrato = saldo_atual = saldos, e a lista soma cada dia',
    async (semente) => {
      const { cena, contas } = await rodar(semente);
      const { contas: nosSaldos, total } = await saldosDe(cena);
      const iniciais = [1_000_000n, 50_000n, -1_234n];
      let soma = 0n;
      for (const [n, contaId] of contas.entries()) {
        const extrato = await extratoDe(cena, ANO, contaId);
        const atual = await centavosEm(contaId);
        soma += atual;
        expect(extrato.saldoFinal).toBe(reais(atual));
        expect(nosSaldos.find(({ id }) => id === contaId)?.saldoAtual).toBe(reais(atual));
        const linhas = await lerTudo(cena, { contaId, inicio: ANO[0], fim: ANO[1] });
        expect(extrato.dias).toEqual(diasDasLinhas(linhas, iniciais[n] ?? 0n));
      }
      expect(total).toBe(reais(soma));
      expect(await incoerenciasNa(cena.empresa)).toEqual([]);

      const tipos = new Set((await linhasDe(cena, { limite: 200 })).map(({ tipo }) => tipo));
      const todos = [
        'ajuste_saldo',
        'estorno',
        'pagamento',
        'recebimento',
        'rendimento',
        'tarifa',
        'transferencia',
      ];
      expect([...tipos].sort()).toEqual(todos);
    },
  );
});

describe('extremos', () => {
  const NOVE_TRI = '9000000000000.00';

  it('as somas do dia, do período e do total passam de numeric(15,2) sem erro nem arredondamento', async () => {
    const cena = await novaCena(app);
    const { contaId, outraContaId } = cena;
    const linha = (sentido: 'entrada' | 'saida', conta = contaId): object => ({
      ...classificado({ tipo: 'ajuste_saldo', sentido, valor: NOVE_TRI, contaId: conta }),
    });
    await gravarNoLivro(
      livroDa(cena),
      linha('entrada'),
      linha('saida'),
      linha('entrada'),
      linha('entrada', outraContaId),
    );
    const doDia = { entradas: '18000000000000.00', saidas: NOVE_TRI, saldo: '9000000010000.00' };
    expect(await extratoDe(cena, ANO)).toMatchObject({
      entradas: doDia.entradas,
      saidas: doDia.saidas,
      saldoFinal: doDia.saldo,
      dias: [{ ...doDia, quantidade: 3 }],
    });
    expect((await extratoDe(cena, ['2026-12-11', '2026-12-31'])).saldoAnterior).toBe(doDia.saldo);
    expect((await saldosDe(cena)).total).toBe('18000000010500.00');
  });

  it('D85 e: linha de antes do corte, que o banco não deixa nascer, não entra no saldo anterior nem nos dias', async () => {
    const cena = await novaCena(app);
    await lancarOk(cena, { dataEfetiva: '2026-11-30' });
    await lancarOk(cena, { dataEfetiva: '2026-12-05', valor: '1.00' });
    await comoDonoEmTransacao(async (conexao) => {
      await conexao.query(`set local session_replication_role = 'replica'`);
      const corte = `update contas_financeiras set data_saldo_inicial = '2026-12-01' where id = $1`;
      await conexao.query(corte, [cena.contaId]);
    });
    const extrato = await extratoDe(cena, ['2026-12-05', '2026-12-31']);
    expect(extrato).toMatchObject({ saldoAnterior: '10000.00', saldoFinal: '9999.00' });
    expect((await extratoDe(cena, ['2026-11-01', '2026-12-31'])).dias).toHaveLength(1);
  });
});
