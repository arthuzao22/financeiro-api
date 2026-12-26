// S6.9c e S6.9d · GET /contas/:id/extrato e GET /contas/saldos pela rota (D85; cenários 1 a 7 e 11), o saldo
// final contra o `saldo_atual`, o retrato único, quem pode e a separação entre empresas.
import { afterAll, describe, expect, it } from 'vitest';
import { Ator } from '../../../domain/permissoes/ator.js';
import { ModulosAtivos } from '../../../domain/permissoes/modulos-ativos.js';
import type { Tx } from '../../../infra/db/banco.js';
import { encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { banco, encerrarAssinatura, encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import {
  ajuste,
  type Cena,
  lancarOk,
  novaCena,
  transferirOk,
} from '../../avulsas/__tests__/apoio-das-avulsas.js';
import { baixarOk } from '../../baixas/__tests__/apoio-da-baixa-multipla.js';
import { centavosEm, estornarOk } from '../../baixas/__tests__/apoio-do-estorno.js';
import { pagando } from '../../baixas/__tests__/apoio-do-lote.js';
import { novoMembro } from '../../baixas/__tests__/apoio-do-pedido-de-excesso.js';
import { reais } from '../../baixas/__tests__/apoio-do-teto.js';
import { novaConta, novoTitulo, pagarOk } from '../../baixas/__tests__/cenario-da-rota-de-baixas.js';
import { sorteioDe } from '../../baixas/__tests__/conta-do-limite.js';
import { ExtratoMapper } from '../mappers/extrato.mapper.js';
import {
  type ContaDoExtrato,
  type ContaNoPeriodo,
  ExtratoRepository,
} from '../repositories/extrato.repository.js';
import { ExtratoService } from '../services/extrato.service.js';
import {
  contasDoParecer,
  type Extrato,
  extratoDe,
  ler,
  linhasDe,
  livroDoParecer,
  recusaDa,
  saldosDe,
} from './apoio-das-consultas.js';

/** Um app só no arquivo (até 30 logins por IP). */
const app = novaApp();

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const DEZEMBRO = ['2026-12-01', '2026-12-31'] as const;

const porDia = ({ dias }: Extrato): string[] => dias.map(({ data, saldo }) => `${data} ${saldo}`);

describe('extrato do parecer', () => {
  it('1: conta sem movimento', async () => {
    const cena = await contasDoParecer(app);
    expect(await extratoDe(cena, DEZEMBRO)).toEqual({
      conta: {
        id: cena.contaId,
        nome: 'Conta C',
        tipo: 'caixa',
        ativo: true,
        dataSaldoInicial: '2026-12-01',
      },
      inicio: '2026-12-01',
      fim: '2026-12-31',
      saldoAnterior: '1000.00',
      entradas: '0.00',
      saidas: '0.00',
      saldoFinal: '1000.00',
      dias: [],
    });
  });

  it('2 a 6, e a quantidade do dia igual à da lista', async () => {
    const cena = await contasDoParecer(app);
    await livroDoParecer(cena);
    const dezembro = await extratoDe(cena, DEZEMBRO);
    expect(dezembro).toMatchObject({ entradas: '1520.00', saidas: '1332.90', saldoFinal: '1187.10' });
    expect(porDia(dezembro)).toEqual([
      '2026-12-03 1487.10',
      '2026-12-10 467.10',
      '2026-12-15 1487.10',
      '2026-12-20 1187.10',
    ]);
    for (const { data, quantidade } of dezembro.dias) {
      const doDia = await linhasDe(cena, { contaId: cena.contaId, inicio: data, fim: data });
      expect(doDia).toHaveLength(quantidade);
    }

    const dia10 = { data: '2026-12-10', entradas: '0.00', saidas: '1020.00', quantidade: 1, saldo: '467.10' };
    const de4a10 = await extratoDe(cena, ['2026-12-04', '2026-12-10']);
    expect(de4a10).toMatchObject({ saldoAnterior: '1487.10', saldoFinal: '467.10', dias: [dia10] });

    const antesDoCorte = await extratoDe(cena, ['2026-11-15', '2026-12-03']);
    expect(antesDoCorte).toMatchObject({
      inicio: '2026-12-01',
      saldoAnterior: '1000.00',
      saldoFinal: '1487.10',
    });

    const caminho = `/contas/${cena.contaId}/extrato`;
    const recusado = await ler(cena, { caminho, consulta: { inicio: '2026-11-01', fim: '2026-11-30' } });
    expect(recusaDa(recusado)).toBe('422 extrato_antes_do_corte');
    expect(recusado.body).toMatchObject({ erro: { detalhes: { dataSaldoInicial: '2026-12-01' } } });

    await lancarOk(cena, { tipo: 'rendimento', valor: '10.00', dataEfetiva: '2026-12-05' });
    expect(porDia(await extratoDe(cena, DEZEMBRO))).toEqual([
      '2026-12-03 1487.10',
      '2026-12-05 1497.10',
      '2026-12-10 477.10',
      '2026-12-15 1497.10',
      '2026-12-20 1197.10',
    ]);
    expect((await extratoDe(cena, ['2026-12-04', '2026-12-10'])).saldoAnterior).toBe('1487.10');
  });

  it('7: 366 dias passam, 367 não, e data inválida é 400', async () => {
    const cena = await contasDoParecer(app);
    expect((await extratoDe(cena, ['2026-12-01', '2027-12-01'])).fim).toBe('2027-12-01');
    const caminho = `/contas/${cena.contaId}/extrato`;
    const invalidas = [
      { inicio: '2026-12-01', fim: '2027-12-02' },
      { inicio: '2026-02-30', fim: '2026-12-31' },
      { inicio: '0000-01-01', fim: '2026-12-31' },
      { inicio: 'x', fim: '2026-12-31' },
      { inicio: '2026-12-01' },
      {},
    ];
    for (const consulta of invalidas) {
      expect(recusaDa(await ler(cena, { caminho, consulta })), JSON.stringify(consulta)).toBe(
        '400 validacao',
      );
    }
  });
});

describe('o saldo do extrato é o do livro', () => {
  /** Baixa, múltipla, transferência, ajuste e estornos, com datas e valores sorteados. */
  async function lancarSorteado(cena: Cena, semente: number): Promise<void> {
    const sorteio = sorteioDe(semente);
    const dia = (de: number, ate: number): string =>
      `2026-12-${String(sorteio.entre(de, ate)).padStart(2, '0')}`;
    const valor = (): string => reais(BigInt(sorteio.entre(1, 90_000)));
    const ids: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      const pago = await pagarOk(cena, await novoTitulo(cena), {
        valorPago: valor(),
        dataEfetiva: dia(1, 15),
      });
      const itens = [await novoTitulo(cena), await novoTitulo(cena)].map((titulo) =>
        pagando(titulo, 0, [BigInt(sorteio.entre(1, 90_000))]),
      );
      const varias = await baixarOk(cena, itens, { dataEfetiva: dia(1, 15) });
      const { saida } = await transferirOk(cena, { valor: valor(), dataEfetiva: dia(1, 15) });
      const sentido = sorteio.um(['entrada', 'saida']);
      const doAjuste = await lancarOk(
        cena,
        ajuste(cena, { sentido, valor: valor(), dataEfetiva: dia(1, 15) }),
      );
      ids.push(pago.baixa.id, varias.baixa.id, saida.id, doAjuste.id);
    }
    for (const id of sorteio.embaralhar(ids).slice(0, 6)) {
      await estornarOk(cena, id, { dataEfetiva: dia(15, 24) });
    }
  }

  it.each([91, 92, 93])(
    'semente %i: o final é o saldo_atual, e cada corte continua do anterior',
    async (semente) => {
      const cena = await contasDoParecer(app);
      await lancarSorteado(cena, semente);
      for (const contaId of [cena.contaId, cena.outraContaId]) {
        const inteiro = await extratoDe(cena, ['2026-12-01', '2026-12-26'], contaId);
        expect(inteiro.saldoFinal).toBe(reais(await centavosEm(contaId)));
        const antes = await extratoDe(cena, ['2026-12-01', '2026-12-12'], contaId);
        const depois = await extratoDe(cena, ['2026-12-13', '2026-12-26'], contaId);
        expect(depois.saldoAnterior).toBe(antes.saldoFinal);
        expect([...antes.dias, ...depois.dias]).toEqual(inteiro.dias);
      }
    },
  );

  it('um lançamento confirmado entre as duas leituras não entra só na segunda', async () => {
    const cena = await contasDoParecer(app);
    class LancaNoMeio extends ExtratoRepository {
      override async conta(tx: Tx, pedido: ContaNoPeriodo): Promise<ContaDoExtrato | null> {
        const conta = await super.conta(tx, pedido);
        await lancarOk(cena, { dataEfetiva: '2026-12-05' });
        await lancarOk(cena, { dataEfetiva: '2026-12-15' });
        return conta;
      }
    }
    const service = new ExtratoService({ banco, extrato: new LancaNoMeio(), mapper: new ExtratoMapper() });
    const vinculo = { usuarioId: cena.usuarioId, organizacaoId: cena.empresa, papel: 'leitura' } as const;
    const ator = Ator.doVinculo(vinculo, ModulosAtivos.semAssinatura());
    const pedido = { contaId: cena.contaId, inicio: '2026-12-10', fim: '2026-12-31' };
    expect(await service.obter(ator, pedido)).toMatchObject({ saldoAnterior: '1000.00', dias: [] });
    expect(await extratoDe(cena, ['2026-12-10', '2026-12-31'])).toMatchObject({
      saldoAnterior: '989.10',
      saldoFinal: '978.20',
    });
  });
});

describe('saldos', () => {
  it('11: C e D; depois, mais uma inativa, que entra no total', async () => {
    const cena = await contasDoParecer(app);
    await livroDoParecer(cena);
    const conta = (id: string, nome: string, saldoAtual: string): object => {
      return { id, nome, tipo: 'caixa', ativo: true, saldoAtual };
    };
    const contas = [conta(cena.contaId, 'Conta C', '1187.10'), conta(cena.outraContaId, 'Conta D', '250.00')];
    expect(await saldosDe(cena)).toEqual({ contas, total: '1437.10' });

    const inativa = await novaConta(cena.empresa, '7.00', false);
    const { contas: tres, total } = await saldosDe(cena);
    expect(total).toBe('1444.10');
    expect(tres).toHaveLength(3);
    expect(tres).toContainEqual(expect.objectContaining({ id: inativa, ativo: false, saldoAtual: '7.00' }));
    expect(await extratoDe(cena, ['2026-12-01', '2026-12-31'], inativa)).toMatchObject({
      conta: { ativo: false },
      saldoFinal: '7.00',
    });
  });

  it('total negativo e saldos de outra empresa fora', async () => {
    const cena = await contasDoParecer(app);
    await novaCena(app);
    await lancarOk(cena, { valor: '1000.00' });
    expect(await saldosDe(cena)).toMatchObject({ total: '-50.00' });
  });
});

describe('acesso', () => {
  it('conta de outra empresa: 404, igual à que não existe', async () => {
    const [a, b] = [await contasDoParecer(app), await contasDoParecer(app)];
    const consulta = { inicio: '2026-12-01', fim: '2026-12-31' };
    const recusado = await ler(a, { caminho: `/contas/${b.contaId}/extrato`, consulta });
    expect(recusaDa(recusado)).toBe('404 nao_encontrado');
    const antesDoCorte = { inicio: '2026-11-01', fim: '2026-11-30' };
    const semRevelar = await ler(a, { caminho: `/contas/${b.contaId}/extrato`, consulta: antesDoCorte });
    expect(recusaDa(semRevelar)).toBe('404 nao_encontrado');
  });

  it('403: o extrato pede as duas permissões, os saldos só cadastros.ver, e os dois o módulo', async () => {
    const cena = await contasDoParecer(app);
    const consulta = { inicio: '2026-12-01', fim: '2026-12-31' };
    const extrato = { caminho: `/contas/${cena.contaId}/extrato`, consulta };
    const saldos = { caminho: '/contas/saldos' };
    const semTitulos = await novoMembro(cena, { negadas: ['titulos.ver'] });
    const semCadastros = await novoMembro(cena, { negadas: ['cadastros.ver'] });
    for (const { sessao } of [semTitulos, semCadastros]) {
      expect(recusaDa(await ler(cena, { ...extrato, sessao }))).toBe('403 sem_permissao');
    }
    expect((await ler(cena, { ...saldos, sessao: semTitulos.sessao })).status).toBe(200);
    expect(recusaDa(await ler(cena, { ...saldos, sessao: semCadastros.sessao }))).toBe('403 sem_permissao');

    await encerrarAssinatura(cena.assinaturaId);
    for (const rota of [extrato, saldos]) expect(recusaDa(await ler(cena, rota))).toBe('403 modulo_inativo');
    expect((await ler(cena, { caminho: '/contas' })).status).toBe(200);
  });
});
