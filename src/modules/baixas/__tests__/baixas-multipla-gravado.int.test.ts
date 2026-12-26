// S6.6c, S6.6d (QA) · POST /baixas: o que fica gravado e como se acha depois (D78 h, D82 d, h, j): 50 títulos com
// comprovante, a movimentação em cada título, a auditoria por parcela e por título, e a repetição da chave.
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dono, encerrarPools } from '../../../infra/db/__tests__/cenario-de-cadastros.js';
import { saldoDe } from '../../../infra/db/__tests__/cenario-do-livro.js';
import { encerrarTudo, novaApp } from '../../auth/__tests__/cenario-de-auth.js';
import { novaChave } from '../../auth/__tests__/cenario-de-senha.js';
import {
  auditadasEm,
  baixarVarias,
  corpoDaMultipla,
  multiplaDe,
  multiplaRecusada,
  tituloLido,
} from './apoio-da-baixa-multipla.js';
import { comprovanteNa, comprovar, resultado } from './apoio-do-comprovante.js';
import { pagando, parcelaDe } from './apoio-do-lote.js';
import { novoMembro } from './apoio-do-pedido-de-excesso.js';
import {
  cenaDePagamento,
  type CenaDePagamento,
  gravadoNa,
  novaConta,
  novoTitulo,
  type TituloDaCena,
  vencerReserva,
} from './cenario-da-rota-de-baixas.js';

const app = novaApp();
let cena: CenaDePagamento;

beforeAll(async () => {
  cena = await cenaDePagamento({}, app);
});

afterAll(async () => {
  await encerrarTudo();
  await encerrarPools();
});

const EM_DIA = '2026-12-10';

/** As baixas que a auditoria guarda de um título: `[movimentação, parcela, valor pago]`. */
async function auditoriaDoTitulo({ tituloId }: TituloDaCena): Promise<unknown[]> {
  const { rows } = await dono.query<{ entidade_id: string; parcela: string; valor: string }>(
    `select entidade_id, depois ->> 'parcelaId' as parcela, depois ->> 'valorPago' as valor
       from auditoria_logs
      where organizacao_id = $1 and acao = 'baixa.pagar' and depois ->> 'tituloId' = $2 order by id`,
    [cena.empresa, tituloId],
  );
  return rows.map(({ entidade_id: id, parcela, valor }) => [id, parcela, valor]);
}

it('D82 d: 50 títulos com um comprovante → uma saída, 50 anexos e tudo liquidado', async () => {
  const contaId = await novaConta(cena.empresa, '10000.00');
  const titulos: TituloDaCena[] = [];
  for (let n = 0; n < 50; n += 1) {
    const valor = `${String(n + 1)}.01`;
    const parcelas = [{ valor, vencimento: EM_DIA }];
    titulos.push(await novoTitulo(cena, { total: valor, parcelas, aprovado: false }));
  }
  const comprovanteArquivoId = await comprovanteNa(cena);
  const itens = titulos.map((titulo, n) => pagando(titulo, 0, [BigInt(n + 1) * 100n + 1n]));
  const resposta = await baixarVarias(cena, corpoDaMultipla(cena, itens, { contaId, comprovanteArquivoId }));

  const { baixa, titulos: baixados } = multiplaDe(resposta);
  // 1 + 2 + … + 50 reais, mais 50 centavos.
  expect(baixa.valorPago).toBe('1275.50');
  expect(await saldoDe(contaId)).toBe('8724.50');
  expect(baixados).toEqual(
    titulos.map(({ tituloId: id }) => ({ id, status: 'liquidado', versao: 2, cadastroAlterado: false })),
  );
  const { rows } = await dono.query<{ titulo_id: string }>(
    `select titulo_id from titulo_anexos where arquivo_id = $1 and movimentacao_id = $2 and tipo = 'comprovante'`,
    [comprovanteArquivoId, baixa.id],
  );
  expect(rows.map((linha) => linha.titulo_id).sort()).toEqual(titulos.map((t) => t.tituloId).sort());
  const auditadas = await auditadasEm(baixa.id);
  expect(auditadas.map(({ tituloId }) => tituloId)).toEqual(titulos.map(({ tituloId }) => tituloId));
  expect(new Set(auditadas.map((a) => [a.valorDaMovimentacao, a.quantidadeDeParcelas].join()))).toEqual(
    new Set(['1275.50,50']),
  );
});

interface Paga {
  readonly t1: TituloDaCena;
  readonly t2: TituloDaCena;
  readonly baixaId: string;
  /** Com a resposta ainda guardada. */
  readonly guardadaRecusada: () => Promise<object>;
  readonly repetir: (mudancas?: object) => Promise<Response>;
  readonly repeticaoRecusada: (mudancas?: object) => Promise<object>;
}

/** T1 com duas parcelas (a segunda, em parte) e T2 com uma, pagos por `quem`. */
async function paga(quem: CenaDePagamento = cena): Promise<Paga> {
  const parcelas = ['1000.00', '500.00'].map((valor) => ({ valor, vencimento: EM_DIA }));
  const t1 = await novoTitulo(cena, { total: '1500.00', parcelas, aprovado: false });
  const t2 = await novoTitulo(cena, { aprovado: false });
  const comEncargos = { multa: 200n, juros: 34n, desconto: 1_000n };
  const itens = [
    pagando(t2, 0, [100_000n]),
    pagando(t1, 1, [20_000n]),
    pagando(t1, 0, [100_000n, comEncargos]),
  ];
  const corpoCom = (mudancas: object = {}): object => corpoDaMultipla(quem, itens, mudancas);
  const chave = novaChave('multipla');
  const { baixa } = multiplaDe(await baixarVarias(quem, corpoCom(), { chave }));
  return {
    ...{ t1, t2, baixaId: baixa.id },
    guardadaRecusada: async () => multiplaRecusada(quem, corpoCom(), { chave }),
    repetir: async (mudancas) => {
      await vencerReserva(chave);
      return baixarVarias(quem, corpoCom(mudancas), { chave });
    },
    repeticaoRecusada: async (mudancas) => {
      await vencerReserva(chave);
      return multiplaRecusada(quem, corpoCom(mudancas), { chave });
    },
  };
}

it('D78 h, D82 j: cada título mostra a parte dele da mesma movimentação, e a auditoria se acha por título', async () => {
  const { t1, t2, baixaId } = await paga();
  const [lido1, lido2] = [await tituloLido(cena, t1.tituloId), await tituloLido(cena, t2.tituloId)];
  const semEncargos = { multa: '0.00', juros: '0.00', desconto: '0.00' };
  const daMovimentacao = { id: baixaId, contaId: cena.contaId, dataEfetiva: '2026-12-09', estornada: false };
  const [p1, p2, doT2] = [parcelaDe(t1, 0), parcelaDe(t1, 1), parcelaDe(t2, 0)];
  expect(lido1.baixas).toHaveLength(2);
  expect(lido1.baixas).toMatchObject([
    {
      ...daMovimentacao,
      ...{ parcelaId: p1, valorPago: '992.34', principal: '1000.00' },
      ...{ multa: '2.00', juros: '0.34', desconto: '10.00' },
    },
    { ...daMovimentacao, ...semEncargos, parcelaId: p2, valorPago: '200.00', principal: '200.00' },
  ]);
  expect(lido2.baixas).toHaveLength(1);
  expect(lido2.baixas).toMatchObject([{ ...daMovimentacao, parcelaId: doT2, valorPago: '1000.00' }]);
  expect([lido1.status, lido1.saldo, lido2.status, lido2.saldo]).toEqual([
    'aberto',
    '300.00',
    'liquidado',
    '0.00',
  ]);

  expect(await auditadasEm(baixaId)).toMatchObject(
    [
      { tituloId: t2.tituloId, parcelaId: doT2, valorPago: '1000.00' },
      { tituloId: t1.tituloId, parcelaId: p2, valorPago: '200.00' },
      {
        ...{ tituloId: t1.tituloId, parcelaId: p1, valorPago: '992.34', principal: '1000.00' },
        encargosInformados: { multa: '2.00', juros: '0.34', desconto: '10.00' },
      },
    ].map((parcela) => ({ ...parcela, valorDaMovimentacao: '2192.34', quantidadeDeParcelas: 3 })),
  );
  expect(await auditoriaDoTitulo(t1)).toEqual([
    [baixaId, p2, '200.00'],
    [baixaId, p1, '992.34'],
  ]);
  expect(await auditoriaDoTitulo(t2)).toEqual([[baixaId, doT2, '1000.00']]);
});

describe('RN-22: a repetição da chave', () => {
  it('quem perdeu a permissão depois de pagar → 403, com a resposta guardada ou não', async () => {
    const membro = await novoMembro(cena, { papel: 'financeiro' });
    const quem = { ...cena, sessao: membro.sessao, usuarioId: membro.usuarioId };
    for (const perdida of ['baixas.registrar', 'titulos.ver']) {
      const daVez = await paga(quem);
      const mudar = async (negadas: readonly string[]): Promise<unknown> =>
        dono.query('update organizacao_usuarios set permissoes_negadas = $2 where usuario_id = $1', [
          membro.usuarioId,
          negadas,
        ]);
      await mudar([perdida]);
      const semPermissao = { status: 403, codigo: 'sem_permissao' };
      expect(await daVez.guardadaRecusada()).toMatchObject(semPermissao);
      expect(await daVez.repeticaoRecusada()).toMatchObject(semPermissao);
      await mudar([]);
      expect(multiplaDe(await daVez.repetir()).baixa.id).toBe(daVez.baixaId);
    }
  });

  it('com um arquivo que não é o ligado → 409, também se só um dos títulos o tem; nos dois, a mesma baixa', async () => {
    const { t1, t2, baixaId, repetir, repeticaoRecusada } = await paga();
    const comprovanteArquivoId = await comprovanteNa(cena);
    const comArquivo = { comprovanteArquivoId };
    const conflito = { status: 409, codigo: 'idempotencia_conflito', detalhes: {} };
    expect(await repeticaoRecusada(comArquivo)).toEqual(conflito);
    for (const { tituloId } of [t2, t1]) {
      expect(await repeticaoRecusada(comArquivo)).toEqual(conflito);
      const anexado = await comprovar(cena, tituloId, {
        arquivoId: comprovanteArquivoId,
        movimentacaoId: baixaId,
      });
      expect(resultado(anexado)).toBe('201');
    }
    const antes = await gravadoNa(cena);
    expect(multiplaDe(await repetir(comArquivo)).baixa.id).toBe(baixaId);
    expect(await gravadoNa(cena)).toEqual(antes);
  });
});
