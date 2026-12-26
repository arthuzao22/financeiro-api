// S6.8b · POST /movimentacoes/:id/estornar do que não é baixa: tarifa, rendimento, ajuste e transferência por
// cada perna (cenários 6, 7, 8, 10 e 24 do parecer), a auditoria, a repetição pela chave, quem pode e outra
// empresa.
import type { Response } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { encerrarAssinatura, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  andouEntre,
  avulsaNa,
  cenaBancaria,
  type CenaBancaria,
  linhasNa,
  livroDa,
  transferir,
} from './apoio-da-avulsa.js';
import { semGravar } from './apoio-do-comprovante.js';
import {
  centavosEm,
  DIA_DO_ESTORNO,
  estornadaDe,
  estornarOk,
  estornoRecusado,
  incoerenciasNa,
  JUSTIFICATIVA,
  pedirEstorno,
} from './apoio-do-estorno.js';
import { novoMembro } from './apoio-do-pedido-de-excesso.js';
import { novaConta, vencerReserva } from './cenario-da-rota-de-baixas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

/** Os dois saldos, em centavos. */
const saldos = async (cena: CenaBancaria): Promise<bigint[]> => [
  await centavosEm(cena.contaId),
  await centavosEm(cena.outraContaId),
];

interface Auditada {
  readonly entidade: string;
  readonly depois: unknown;
}

async function auditoriasNa(empresa: string): Promise<Auditada[]> {
  const { rows } = await dono.query<Auditada>(
    `select entidade_id as entidade, depois from auditoria_logs
      where organizacao_id = $1 and acao = 'movimentacao.estornar' and entidade_tipo = 'movimentacao'`,
    [empresa],
  );
  return rows;
}

describe('tarifa, rendimento e ajuste', () => {
  it.each([
    ['tarifa', 'saida', 'entrada'],
    ['rendimento', 'entrada', 'saida'],
    ['ajuste_saldo', 'saida', 'entrada'],
    ['ajuste_saldo', 'entrada', 'saida'],
  ])('%s de %s: a conta volta, sem par nem título, com uma auditoria', async (tipo, sentido, inverso) => {
    const cena = await cenaBancaria(app);
    const { contaId } = cena;
    const id = await avulsaNa(cena, { tipo, sentido, descricao: 'Cesta' });
    expect(await centavosEm(contaId)).toBe(sentido === 'saida' ? 998_910n : 1_001_090n);

    const { estorno, ...resto } = await estornarOk(cena, id);

    const comum = { contaId, dataEfetiva: DIA_DO_ESTORNO, valor: '10.90', sentido: inverso };
    const descricao = 'Estorno: Cesta';
    expect(estorno).toEqual({ id: estorno.id, estornoDeId: id, parId: null, ...comum, descricao });
    expect(resto).toEqual({ estornoDaOutraPerna: null, titulos: [] });
    expect(await centavosEm(contaId)).toBe(1_000_000n);
    const { dataEfetiva, valor } = comum;
    const pernas = [{ movimentacaoId: id, estornoId: estorno.id, contaId, sentido: inverso }];
    const depois = { justificativa: JUSTIFICATIVA, tipo, dataEfetiva, valor, parId: null, pernas };
    expect(await auditoriasNa(cena.empresa)).toEqual([{ entidade: id, depois }]);
    expect(await incoerenciasNa(cena.empresa)).toEqual([]);
  });

  it('10: a tarifa de novembro estornada em dezembro deixa os dois meses como foram', async () => {
    const cena = await cenaBancaria(app);
    const id = await avulsaNa(cena, { data: '2026-11-28' });
    await estornarOk(cena, id, { dataEfetiva: '2026-12-03' });
    expect(await andouEntre(cena.contaId, '2026-11-01', '2026-11-30')).toBe(-1_090);
    expect(await andouEntre(cena.contaId, '2026-12-01', '2026-12-31')).toBe(1_090);
    expect(await centavosEm(cena.contaId)).toBe(1_000_000n);
  });
});

describe('transferência', () => {
  it.each(['saida', 'entrada'] as const)('6 e 7: pela perna de %s, desfaz as duas', async (pedida) => {
    const cena = await cenaBancaria(app);
    const { empresa, contaId, outraContaId } = cena;
    const pernas = await transferir(cena);
    expect(await saldos(cena)).toEqual([850_000n, 200_000n]);

    const dataEfetiva = '2026-12-22';
    const { estorno, estornoDaOutraPerna, titulos } = await estornarOk(cena, pernas[pedida], { dataEfetiva });

    const comum = { dataEfetiva, valor: '1500.00', descricao: 'Estorno: Transferência entre contas' };
    const daSaida = { ...comum, estornoDeId: pernas.saida, contaId, sentido: 'entrada' };
    const daEntrada = { ...comum, estornoDeId: pernas.entrada, contaId: outraContaId, sentido: 'saida' };
    const esperadas = pedida === 'saida' ? [daSaida, daEntrada] : [daEntrada, daSaida];
    expect([estorno, estornoDaOutraPerna]).toMatchObject(esperadas);
    expect(titulos).toEqual([]);
    expect(await saldos(cena)).toEqual([1_000_000n, 50_000n]);
    expect(await andouEntre(contaId, '2026-01-01', '2026-12-21')).toBe(-150_000);

    const linhas = await linhasNa(empresa);
    const pares = new Set(linhas.map(({ par }) => par));
    expect([linhas.length, pares.size, pares.has(null)]).toEqual([4, 2, false]);
    expect(estorno.parId).toBe(estornoDaOutraPerna?.parId);
    expect(linhas.filter(({ par }) => par === estorno.parId).map(({ tipo }) => tipo)).toEqual([
      'estorno',
      'estorno',
    ]);

    // Uma auditoria só, sempre na perna de saída.
    const [auditada, ...outras] = await auditoriasNa(empresa);
    expect(outras).toEqual([]);
    const retratoDe = ({ id, estornoDeId, contaId: conta, sentido }: typeof estorno): object => ({
      movimentacaoId: estornoDeId,
      estornoId: id,
      contaId: conta,
      sentido,
    });
    const retratos = [estorno, estornoDaOutraPerna ?? estorno].map(retratoDe);
    const { parId } = estorno;
    const depois = { tipo: 'transferencia', justificativa: JUSTIFICATIVA, parId, pernas: retratos };
    expect(auditada).toMatchObject({ entidade: pernas.saida, depois });

    const [mesma, outra] = pedida === 'saida' ? ['saida', 'entrada'] : ['entrada', 'saida'];
    for (const [perna, estornoId] of [
      [mesma, estorno.id],
      [outra, estornoDaOutraPerna?.id],
    ] as const) {
      const id = perna === 'saida' ? pernas.saida : pernas.entrada;
      const recusa = { status: 409, codigo: 'estorno_existente', detalhes: { estornoId } };
      expect(await estornoRecusado(cena, { id })).toEqual(recusa);
    }
  });

  it('8: com uma das contas inativa, nada é desfeito, por qualquer perna; as duas, a do pedido', async () => {
    const cena = await cenaBancaria(app);
    const pernas = await transferir(cena);
    const terceira = await novaConta(cena.empresa, '0.00');
    const zerando = { ...cena, contaId: cena.outraContaId, outraContaId: terceira };
    await transferir(zerando, { valor: '2000.00' });
    const inativar = async (contaId: string): Promise<unknown> =>
      dono.query('update contas_financeiras set ativo = false where id = $1', [contaId]);

    await inativar(cena.outraContaId);
    const daOutra = { status: 422, codigo: 'conta_inativa', detalhes: { contaId: cena.outraContaId } };
    for (const id of [pernas.saida, pernas.entrada]) {
      expect(await estornoRecusado(cena, { id })).toEqual(daOutra);
    }
    await inativar(cena.contaId);
    const daSaida = { ...daOutra, detalhes: { contaId: cena.contaId } };
    expect(await estornoRecusado(cena, { id: pernas.saida })).toEqual(daSaida);
    expect(await estornoRecusado(cena, { id: pernas.entrada })).toEqual(daOutra);
    expect(await saldos(cena)).toEqual([850_000n, 0n]);
  });
});

describe('o que não se estorna', () => {
  it('data depois de hoje ou antes da original; e o próprio estorno, mesmo sem o módulo', async () => {
    const cena = await cenaBancaria(app);
    const { entrada: id } = await transferir(cena);
    const futura = await estornoRecusado(cena, { id, corpo: { dataEfetiva: '2099-01-01' } });
    expect(futura).toMatchObject({ status: 422, codigo: 'data_efetiva_futura' });
    const antes = await estornoRecusado(cena, { id, corpo: { dataEfetiva: '2026-12-19' } });
    const detalhes = { dataEfetiva: '2026-12-20' };
    expect(antes).toEqual({ status: 422, codigo: 'estorno_antes_da_movimentacao', detalhes });

    const { estorno } = await estornarOk(cena, id);
    const doEstorno = { status: 422, codigo: 'estorno_nao_estornavel' };
    expect(await estornoRecusado(cena, { id: estorno.id })).toMatchObject(doEstorno);
    await encerrarAssinatura(cena.assinaturaId);
    expect(await estornoRecusado(cena, { id: estorno.id })).toMatchObject(doEstorno);
  });

  it('saldo que não cabe na segunda conta → 422, e a primeira não anda', async () => {
    const base = await cenaBancaria(app);
    const cheia = await novaConta(base.empresa, '9999999999999.99');
    const cena = { ...base, contaId: cheia };
    const { entrada: id } = await transferir(cena, { valor: '100.00' });
    await avulsaNa(cena, { tipo: 'rendimento', sentido: 'entrada', valor: '100.00' });
    const recusa = { status: 422, codigo: 'saldo_fora_do_limite' };
    expect(await estornoRecusado(cena, { id })).toMatchObject(recusa);
  });
});

describe('a mesma chave, depois de 48 h', () => {
  it('201 com o mesmo estorno, sem gravar nem auditar; outra data ou movimentação → 409', async () => {
    const cena = await cenaBancaria(app);
    const { saida, entrada } = await transferir(cena);
    const tarifa = await avulsaNa(cena);
    const chave = novaChave('estorno');
    const pedir = async (id: string, corpo: object = {}): Promise<Response> => {
      const resposta = await pedirEstorno(cena, { id, corpo }, { chave });
      await vencerReserva(chave);
      return resposta;
    };
    const primeira = estornadaDe(await pedir(entrada));
    const gravadas = await linhasNa(cena.empresa);

    const repetida = estornadaDe(await pedir(entrada, { justificativa: 'Outro texto qualquer' }));
    expect(repetida).toEqual(primeira);
    expect(repetida.estornoDaOutraPerna?.estornoDeId).toBe(saida);

    for (const [id, corpo] of [
      [saida, {}],
      [tarifa, {}],
      [entrada, { dataEfetiva: '2026-12-22' }],
    ] as const) {
      const recusa = await semGravar(cena, async () => pedir(id, corpo));
      expect(recusa).toMatchObject({ status: 409, codigo: 'idempotencia_conflito' });
    }
    expect(await linhasNa(cena.empresa)).toEqual(gravadas);
    expect(await auditoriasNa(cena.empresa)).toHaveLength(1);
    expect(await saldos(cena)).toEqual([998_910n, 50_000n]);
  });

  it('a tarifa repetida volta igual, sem a outra perna', async () => {
    const cena = await cenaBancaria(app);
    const id = await avulsaNa(cena);
    const chave = novaChave('estorno');
    const primeira = estornadaDe(await pedirEstorno(cena, { id }, { chave }));
    await vencerReserva(chave);
    expect(estornadaDe(await pedirEstorno(cena, { id }, { chave }))).toEqual(primeira);
    expect(await linhasNa(cena.empresa)).toHaveLength(2);
  });
});

describe('quem pode', () => {
  it('24: sem uma das três permissões → 403 sem_permissao; o financeiro estorna', async () => {
    const cena = await cenaBancaria(app);
    const id = await avulsaNa(cena);
    for (const permissao of ['bancario.movimentar', 'baixas.estornar', 'titulos.ver'] as const) {
      const { sessao } = await novoMembro(cena, { negadas: [permissao] });
      const recusa = { status: 403, codigo: 'sem_permissao', detalhes: { permissao } };
      expect(await estornoRecusado(cena, { id }, { sessao })).toEqual(recusa);
    }
    const { sessao } = await novoMembro(cena, { papel: 'financeiro' });
    estornadaDe(await pedirEstorno(cena, { id }, { sessao }));
  });

  it('24: com o módulo desligado → 403 modulo_inativo, também para quem não tem a permissão', async () => {
    const cena = await cenaBancaria(app);
    const { sessao } = await novoMembro(cena, { negadas: ['bancario.movimentar'] });
    const { saida: id } = await transferir(cena);
    await encerrarAssinatura(cena.assinaturaId);
    const recusa = { status: 403, codigo: 'modulo_inativo', detalhes: { modulo: 'bancario' } };
    expect(await estornoRecusado(cena, { id })).toEqual(recusa);
    expect(await estornoRecusado(cena, { id }, { sessao })).toEqual(recusa);
  });

  it('a de outra empresa → 404, com ou sem o módulo, e nada muda lá', async () => {
    const [cena, outra] = [await cenaBancaria(app), await cenaBancaria(app)];
    const { saida, entrada } = await transferir(outra);
    const tarifa = await avulsaNa(outra);
    const antes = await linhasNa(outra.empresa);
    const recusa = { status: 404, codigo: 'nao_encontrado' };
    for (const id of [saida, entrada, tarifa]) {
      expect(await estornoRecusado(cena, { id })).toMatchObject(recusa);
    }
    await encerrarAssinatura(cena.assinaturaId);
    expect(await estornoRecusado(cena, { id: tarifa })).toMatchObject(recusa);
    expect(await linhasNa(livroDa(outra).organizacaoId)).toEqual(antes);
    expect(await saldos(outra)).toEqual([848_910n, 200_000n]);
  });
});
