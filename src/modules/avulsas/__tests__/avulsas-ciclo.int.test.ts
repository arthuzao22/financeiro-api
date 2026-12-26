// S6.8 (QA) · o ciclo inteiro pela rota: a conta zerada e desativada no meio (cenário 8), o estorno com a categoria e
// o centro já desativados, a sobra do cliente (18 e 19), e baixas, avulsas, transferências e estornos sorteados, com
// semente fixa, contra uma conta feita à parte em memória.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools, inserirCentro } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { linhasNa } from '../../baixas/__tests__/apoio-da-avulsa.js';
import { baixarOk } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { tituloAReceber } from '../../baixas/__tests__/apoio-de-recebimento.js';
import { resultado } from '../../baixas/__tests__/apoio-do-comprovante.js';
import {
  centavosEm,
  estornarOk,
  estornoRecusado,
  incoerenciasNa,
  noBanco,
  pedirEstorno,
} from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import { reais } from '../../baixas/__tests__/apoio-do-teto.js';
import {
  novaConta,
  novoTitulo,
  pagarOk,
  PARCELA_T,
  type TituloDaCena,
} from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { type Sorteio, sorteioDe } from '../../baixas/__tests__/conta-do-limite.js';
import { agirNoCentro } from '../../centros-de-custo/__tests__/cenario-de-centros-de-custo.js';
import { agir } from '../../contas-financeiras/__tests__/cenario-de-contas.js';
import { postar } from '../../plano-de-contas/__tests__/cenario-de-plano-de-contas.js';
import { ajuste, type Cena, lancarOk, novaCena, saldos, transferirOk } from './apoio-das-avulsas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Quanto a categoria soma no livro, em centavos, com o sentido de cada movimentação e sem as estornadas. */
async function naCategoria(categoriaId: string): Promise<number> {
  const { rows } = await dono.query<{ total: number }>(
    `select coalesce(sum(case m.sentido when 'entrada' then c.valor else -c.valor end) * 100, 0)::int as total
       from movimentacao_classificacoes c join movimentacoes m on m.id = c.movimentacao_id
      where c.categoria_id = $1
        and not exists (select 1 from movimentacoes e where e.estorno_de_id = m.id)`,
    [categoriaId],
  );
  return rows[0]?.total ?? 0;
}

it('8 (D72 g), tudo pela rota: B zerada e desativada recusa o estorno das duas pernas; reativada, volta', async () => {
  const cena = await novaCena(app);
  const { sessao, outraContaId: b } = cena;
  const { saida, entrada } = await transferirOk(cena);
  const c = await novaConta(cena.empresa, '0.00');
  await transferirOk(cena, { contaOrigemId: b, contaDestinoId: c, valor: '2000.00' });
  expect(resultado(await agir(app, sessao, { id: b, acao: 'desativar', versao: 1 }))).toBe('200');

  const inativa = { status: 422, codigo: 'conta_inativa', detalhes: { contaId: b } };
  for (const { id } of [saida, entrada]) expect(await estornoRecusado(cena, { id })).toEqual(inativa);
  expect(await saldos(cena)).toEqual([850_000n, 0n]);

  expect(resultado(await agir(app, sessao, { id: b, acao: 'ativar', versao: 2 }))).toBe('200');
  await estornarOk(cena, entrada.id);
  expect([...(await saldos(cena)), await centavosEm(c)]).toEqual([1_000_000n, -150_000n, 200_000n]);
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
});

it('a categoria e o centro desativados depois não impedem o estorno', async () => {
  const cena = await novaCena(app);
  const { sessao, categoriaId, patrimonialId, empresa: organizacaoId } = cena;
  const centroDeCustoId = await inserirCentro({ organizacaoId });
  const tarifa = await lancarOk(cena, { centroDeCustoId });
  const doAjuste = await lancarOk(cena, ajuste(cena, { sentido: 'entrada' }));
  const corpo = { versao: 1 };
  const desativadas = [
    await postar(app, sessao, { caminho: `/categorias/${categoriaId}/desativar`, corpo }),
    await postar(app, sessao, { caminho: `/categorias/${patrimonialId}/desativar`, corpo }),
    await agirNoCentro(app, sessao, { id: centroDeCustoId, acao: 'desativar', corpo }),
  ];
  expect(desativadas.map(resultado)).toEqual(['200', '200', '200']);
  for (const { id } of [tarifa, doAjuste]) await estornarOk(cena, id);
  expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
});

it('18 e 19 (P-56): a sobra fica na categoria até ser usada, e desfazer a baixa não a desfaz', async () => {
  const cena = await novaCena(app);
  const { contaId, patrimonialId } = cena;
  const vendido = await tituloAReceber(cena);
  const { baixa } = await pagarOk(cena, vendido, { valorPago: '1000.00' });
  const sobra = await lancarOk(cena, ajuste(cena, { sentido: 'entrada', valor: '10.00' }));
  expect([await centavosEm(contaId), await naCategoria(patrimonialId)]).toEqual([1_101_000n, 1_000]);

  const parcelas = [{ valor: '500.00', vencimento: '2026-12-01' }];
  const outro = await novoTitulo(cena, { tipo: 'receber', total: '500.00', parcelas, aprovado: false });
  await pagarOk(cena, outro, { valorPago: '500.00' });
  await lancarOk(cena, ajuste(cena, { valor: '10.00' }));
  expect([await centavosEm(contaId), await naCategoria(patrimonialId)]).toEqual([1_150_000n, 0]);
  expect((await noBanco(outro.tituloId)).status).toBe('liquidado');

  await estornarOk(cena, baixa.id);
  expect((await noBanco(vendido.tituloId)).status).toBe('aberto');
  expect(await centavosEm(contaId)).toBe(1_050_000n);
  await estornarOk(cena, sobra.id);
  expect([await centavosEm(contaId), await naCategoria(patrimonialId)]).toEqual([1_049_000n, -1_000]);
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
});

const CEM = 100_000n;

/** O título de uma parcela de R$ 1.000,00 como a conta à parte diz que está. */
interface NaConta {
  readonly tipo: 'pagar' | 'receber';
  readonly gravado: TituloDaCena;
  versao: number;
  baixado: bigint;
}

interface Pago {
  readonly titulo: NaConta;
  readonly principal: bigint;
}

interface Lancada {
  readonly tipo: 'baixa' | 'avulsa' | 'transferencia';
  /** Duas na transferência. */
  readonly ids: readonly string[];
  /** Quanto cada conta andou. */
  readonly andou: readonly (readonly [contaId: string, centavos: bigint])[];
  readonly pagos: readonly Pago[];
  estornada: boolean;
}

interface Mundo {
  readonly cena: Cena;
  readonly sorteio: Sorteio;
  readonly titulos: readonly NaConta[];
  readonly saldos: Map<string, bigint>;
  readonly lancadas: Lancada[];
  readonly feitas: string[];
}

async function novoMundo(semente: number): Promise<Mundo> {
  const cena = await novaCena(app);
  const naConta = (tipo: NaConta['tipo'], gravado: TituloDaCena): NaConta => {
    return { tipo, gravado, versao: gravado.versao, baixado: 0n };
  };
  const titulos: NaConta[] = [];
  for (let n = 0; n < 3; n += 1) {
    titulos.push(naConta('pagar', await novoTitulo(cena, { parcelas: [PARCELA_T] })));
    titulos.push(naConta('receber', await tituloAReceber(cena)));
  }
  const contas = new Map([
    [cena.contaId, 1_000_000n],
    [cena.outraContaId, 50_000n],
    [await novaConta(cena.empresa, '0.00'), 0n],
  ]);
  return { cena, sorteio: sorteioDe(semente), titulos, saldos: contas, lancadas: [], feitas: [] };
}

function andar(mundo: Mundo, { andou, pagos }: Lancada, sinal: 1n | -1n): void {
  for (const [contaId, centavos] of andou) {
    mundo.saldos.set(contaId, (mundo.saldos.get(contaId) ?? 0n) + centavos * sinal);
  }
  for (const { titulo, principal } of pagos) {
    titulo.baixado += principal * sinal;
    titulo.versao += 1;
  }
}

function guardar(mundo: Mundo, lancada: Omit<Lancada, 'estornada'>): void {
  const nova = { ...lancada, estornada: false };
  mundo.lancadas.push(nova);
  andar(mundo, nova, 1n);
}

const sortearContas = ({ sorteio, saldos: contas }: Mundo): [string, string] => {
  const [uma = '', outra = ''] = sorteio.embaralhar([...contas.keys()]);
  return [uma, outra];
};

/** Uma ou várias parcelas do mesmo tipo, numa movimentação. */
async function baixar(mundo: Mundo): Promise<void> {
  const { cena: base, sorteio, titulos } = mundo;
  const tipo = sorteio.um(['pagar', 'receber']);
  const comSaldo = titulos.filter((titulo) => titulo.tipo === tipo && titulo.baixado < CEM);
  const pagos = sorteio.embaralhar(comSaldo).map((titulo): Pago => {
    const falta = CEM - titulo.baixado;
    return { titulo, principal: sorteio.chance(50) ? falta : BigInt(sorteio.entre(1, Number(falta))) };
  });
  if (pagos.length === 0) return;
  const [contaId] = sortearContas(mundo);
  const itens = pagos.map(({ titulo, principal }) =>
    pagando({ ...titulo.gravado, versao: titulo.versao }, 0, [principal]),
  );
  const { baixa } = await baixarOk({ ...base, contaId }, itens, { dataEfetiva: '2026-12-14' });
  const total = pagos.reduce((soma, { principal }) => soma + principal, 0n);
  const andou = [[contaId, tipo === 'pagar' ? -total : total]] as const;
  mundo.feitas.push(tipo);
  guardar(mundo, { tipo: 'baixa', ids: [baixa.id], andou, pagos });
}

async function lancarAvulsa(mundo: Mundo): Promise<void> {
  const { cena, sorteio } = mundo;
  const [contaId] = sortearContas(mundo);
  const centavos = BigInt(sorteio.entre(1, 300_000));
  const valor = reais(centavos);
  const [nome, sinal, corpo] = sorteio.um<readonly [string, 1n | -1n, object]>([
    ['tarifa', -1n, {}],
    ['rendimento', 1n, { tipo: 'rendimento' }],
    ['ajuste de saída', -1n, ajuste(cena)],
    ['ajuste de entrada', 1n, ajuste(cena, { sentido: 'entrada' })],
  ]);
  const { id } = await lancarOk(cena, { ...corpo, contaId, valor });
  mundo.feitas.push(nome);
  guardar(mundo, { tipo: 'avulsa', ids: [id], andou: [[contaId, centavos * sinal]], pagos: [] });
}

async function transferirUma(mundo: Mundo): Promise<void> {
  const [contaOrigemId, contaDestinoId] = sortearContas(mundo);
  const centavos = BigInt(mundo.sorteio.entre(1, 300_000));
  const corpo = { contaOrigemId, contaDestinoId, valor: reais(centavos) };
  const { saida, entrada } = await transferirOk(mundo.cena, corpo);
  const andou = [
    [contaOrigemId, -centavos],
    [contaDestinoId, centavos],
  ] as const;
  mundo.feitas.push('transferencia');
  guardar(mundo, { tipo: 'transferencia', ids: [saida.id, entrada.id], andou, pagos: [] });
}

/** Qualquer uma, por qualquer perna: a já estornada é recusada, e a conta à parte não anda. */
async function estornarUma(mundo: Mundo): Promise<void> {
  const [sorteada] = mundo.sorteio.embaralhar(mundo.lancadas);
  if (sorteada === undefined) return;
  const [id = ''] = mundo.sorteio.embaralhar(sorteada.ids);
  const resposta: Response = await pedirEstorno(mundo.cena, { id });
  if (sorteada.estornada) {
    mundo.feitas.push('estorno repetido');
    expect(resultado(resposta)).toBe('409 estorno_existente');
    return;
  }
  expect(resultado(resposta)).toBe('201');
  mundo.feitas.push(`estorno de ${sorteada.tipo}`);
  sorteada.estornada = true;
  andar(mundo, sorteada, -1n);
}

/** O que não fecha nos pares e nas classificações, refeito das linhas. */
async function paresTortosNa(empresa: string): Promise<unknown[]> {
  const { rows } = await dono.query<Record<string, unknown>>(
    `with doLivro as (
       select m.*, coalesce(o.tipo, m.tipo) as natureza, o.par_id as par_original
         from movimentacoes m left join movimentacoes o on o.id = m.estorno_de_id where m.organizacao_id = $1)
     select 'transferência sem par' as erro, id from doLivro where (natureza = 'transferencia') <> (par_id is not null)
     union all
     select 'par torto', par_id from doLivro where par_id is not null group by par_id
      having count(*) <> 2 or count(*) filter (where sentido = 'saida') <> 1 or count(distinct conta_id) <> 2
          or count(distinct valor) <> 1 or count(distinct data_efetiva) <> 1 or count(distinct tipo) <> 1
          or count(distinct par_original) > 1
     union all
     select 'transferências não somam zero', null from doLivro where natureza = 'transferencia'
      having sum(case sentido when 'entrada' then valor else -valor end) <> 0
     union all
     select 'classificação da avulsa', d.id from doLivro d
      where (d.tipo in ('tarifa', 'rendimento', 'ajuste_saldo')) <> exists (
        select 1 from movimentacao_classificacoes c where c.movimentacao_id = d.id and c.valor = d.valor)`,
    [empresa],
  );
  return rows;
}

async function conferir(mundo: Mundo): Promise<void> {
  const { cena, titulos, lancadas } = mundo;
  for (const [contaId, saldo] of mundo.saldos) expect(await centavosEm(contaId)).toBe(saldo);
  for (const { gravado, versao, baixado } of titulos) {
    const status = baixado === CEM ? 'liquidado' : 'aberto';
    expect(await noBanco(gravado.tituloId)).toMatchObject({ status, versao });
  }
  expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  expect(await paresTortosNa(cena.empresa)).toEqual([]);
  const linhas = lancadas.reduce((soma, { ids, estornada }) => soma + ids.length * (estornada ? 2 : 1), 0);
  expect(await linhasNa(cena.empresa)).toHaveLength(linhas);
}

describe('C-02, RN-01, RN-04: baixas, avulsas, transferências e estornos em ordem sorteada', () => {
  const feitas: string[] = [];

  // Até 28 escritas por empresa: o limite é 30 por minuto.
  it.each([81, 82, 83, 84, 85])('semente %i: o banco e a conta à parte terminam iguais', async (semente) => {
    const mundo = await novoMundo(semente);
    for (let n = 0; n < 28; n += 1) {
      const lancarUma = mundo.sorteio.um([baixar, lancarAvulsa, transferirUma]);
      await (mundo.sorteio.chance(40) ? estornarUma : lancarUma)(mundo);
    }
    await conferir(mundo);
    feitas.push(...mundo.feitas);
  });

  it('o sorteio passou por tudo', () => {
    const vezes = new Map<string, number>();
    for (const feita of feitas) vezes.set(feita, (vezes.get(feita) ?? 0) + 1);
    const estornos = ['baixa', 'avulsa', 'transferencia'].map((tipo) => `estorno de ${tipo}`);
    const avulsas = ['tarifa', 'rendimento', 'ajuste de saída', 'ajuste de entrada'];
    const tudo = ['pagar', 'receber', 'transferencia', ...avulsas, ...estornos, 'estorno repetido'];
    expect(tudo.filter((feita) => (vezes.get(feita) ?? 0) < 3)).toEqual([]);
  });
});
